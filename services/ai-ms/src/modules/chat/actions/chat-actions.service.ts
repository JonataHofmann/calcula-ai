import { ConflictException, Injectable, Logger, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import type { AssistantAction, AssistantActionKind, AssistantActionStatus, AuthenticatedUser } from '@finance/contracts';
import { AIAbortedError } from '../../../common/ai-provider';
import { AssistantActionEntity } from '../../../database/entities/assistant-action.entity';
import { FinanceApiClient, FinanceApiError } from '../tools/finance-api.client';
import type { PreparedAction, ToolContext, ToolResult } from '../tools/tool.types';
import { AssistantSettingsService } from '../settings/assistant-settings.service';

/** Tempo para o usuário confirmar uma ação proposta (depois disso ela expira). */
export const ACTION_TTL_MS = 30 * 60 * 1000;

/** Porta usada pelo agente: registra a ação e (sem confirmação prévia) a executa. */
export interface ActionsPort {
  /** `true` = o usuário quer confirmar antes (a ação fica pendente e vira card no chat). */
  confirmBefore: boolean;
  submit(kind: AssistantActionKind, prepared: PreparedAction, ctx: ToolContext): Promise<{ view: AssistantAction; result: ToolResult }>;
}

/**
 * Ações de escrita do assistente (criar despesa/receita/categoria/conta/cartão). A confirmação é
 * SEMPRE do usuário via endpoint próprio que recebe só o id: o corpo enviado ao api é o que o
 * servidor montou e gravou (`payload`) — nem o modelo nem o cliente podem alterá-lo depois.
 * Nunca loga payload/valores; só tipo e status.
 */
@Injectable()
export class ChatActionsService {
  private readonly logger = new Logger(ChatActionsService.name);

  constructor(
    @InjectRepository(AssistantActionEntity) private readonly repo: Repository<AssistantActionEntity>,
    private readonly api: FinanceApiClient,
    @Optional() private readonly settings?: AssistantSettingsService,
  ) {}

  /** Porta de um turno (conversa/mensagem do assistente já conhecidas). */
  forTurn(userId: string, conversationId: string, messageId: string, confirmBefore: boolean): ActionsPort {
    return {
      confirmBefore,
      submit: async (kind, prepared, ctx) => {
        const entity = await this.repo.save(
          this.repo.create({
            id: uuidv4(),
            userId,
            conversationId,
            messageId,
            kind,
            status: 'pending',
            title: prepared.title,
            fields: prepared.fields,
            payload: prepared.request,
            resultMessage: null,
            resolvedAt: null,
          }),
        );

        if (confirmBefore) {
          this.logger.log(`action proposed kind=${kind}`);
          return {
            view: this.toView(entity),
            result: {
              ok: true,
              data: {
                status: 'awaiting_user_confirmation',
                message:
                  'A ação foi mostrada ao usuário em um cartão com os botões Confirmar e Cancelar. Ela AINDA NÃO foi realizada: peça para ele confirmar no cartão e não diga que já foi feita.',
              },
            },
          };
        }

        const outcome = await this.execute(entity, ctx.bearer, ctx.signal);
        return {
          view: this.toView(entity),
          result: outcome.ok
            ? { ok: true, data: { status: 'done', message: entity.resultMessage } }
            : { ok: false, code: outcome.code, message: entity.resultMessage ?? 'Não foi possível concluir a ação' },
        };
      },
    };
  }

  /** Ações da conversa (para exibir os cards ao reabrir e para o histórico do modelo). */
  async listForConversation(conversationId: string): Promise<AssistantActionEntity[]> {
    return this.repo.find({ where: { conversationId }, order: { createdAt: 'ASC' } });
  }

  /** Usuário clicou em Confirmar. 404 se não for dele; 409 se já resolvida/expirada/ações desligadas. */
  async confirm(user: AuthenticatedUser, id: string, bearer: string, signal?: AbortSignal): Promise<AssistantAction> {
    const entity = await this.findOwned(user.id, id);
    this.assertStillPending(entity);

    if (this.settings && !(await this.settings.actionsForTurn(user.id)).enabled) {
      throw new ConflictException({ code: 'ACTIONS_DISABLED', message: 'As ações do assistente estão desativadas nas configurações.' });
    }

    // Reivindica a ação de forma atômica: clique duplo/duas abas nunca executam duas vezes.
    const claim = await this.repo.update({ id, userId: user.id, status: 'pending' }, { status: 'confirmed' });
    if (claim && 'affected' in claim && claim.affected === 0) {
      throw new ConflictException({ code: 'ACTION_NOT_PENDING', message: 'Esta ação já foi resolvida.' });
    }
    entity.status = 'confirmed';

    const outcome = await this.execute(entity, bearer, signal);
    if (!outcome.ok && outcome.code === 'UNAUTHENTICATED') {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sessão expirada' });
    }
    return this.toView(entity);
  }

  async cancel(user: AuthenticatedUser, id: string): Promise<AssistantAction> {
    const entity = await this.findOwned(user.id, id);
    this.assertStillPending(entity);
    const claim = await this.repo.update({ id, userId: user.id, status: 'pending' }, { status: 'cancelled', resolvedAt: new Date() });
    if (claim && 'affected' in claim && claim.affected === 0) {
      throw new ConflictException({ code: 'ACTION_NOT_PENDING', message: 'Esta ação já foi resolvida.' });
    }
    entity.status = 'cancelled';
    this.logger.log(`action cancelled kind=${entity.kind}`);
    return this.toView(entity);
  }

  /** Visão para o cliente: só texto de apresentação (nunca payload). `pending` vencida vira `expired`. */
  toView(e: AssistantActionEntity): AssistantAction {
    const expired = e.status === 'pending' && Date.now() - e.createdAt.getTime() > ACTION_TTL_MS;
    return {
      id: e.id,
      kind: e.kind,
      status: (expired ? 'expired' : e.status) as AssistantActionStatus,
      title: e.title,
      fields: e.fields,
      resultMessage: e.resultMessage,
      createdAt: e.createdAt.toISOString(),
    };
  }

  private async findOwned(userId: string, id: string): Promise<AssistantActionEntity> {
    const entity = await this.repo.findOne({ where: { id, userId } });
    if (!entity) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Ação não encontrada' });
    return entity;
  }

  private assertStillPending(entity: AssistantActionEntity): void {
    if (entity.status !== 'pending') {
      throw new ConflictException({ code: 'ACTION_NOT_PENDING', message: 'Esta ação já foi resolvida.' });
    }
    if (this.toView(entity).status === 'expired') {
      throw new ConflictException({ code: 'ACTION_EXPIRED', message: 'Esta ação expirou. Peça ao assistente para preparar de novo.' });
    }
  }

  /** Chama o api com o Bearer do PRÓPRIO usuário e grava o desfecho. Nunca lança por falha do api. */
  private async execute(
    entity: AssistantActionEntity,
    bearer: string,
    signal?: AbortSignal,
  ): Promise<{ ok: true } | { ok: false; code: 'VALIDATION' | 'NOT_FOUND' | 'UNAUTHENTICATED' | 'DATA_UNAVAILABLE' }> {
    const { path, body, successMessage } = entity.payload;
    let outcome: { ok: true } | { ok: false; code: 'VALIDATION' | 'NOT_FOUND' | 'UNAUTHENTICATED' | 'DATA_UNAVAILABLE'; message: string };
    try {
      await this.api.post(path, body, { bearer, signal });
      outcome = { ok: true };
    } catch (error) {
      if (error instanceof AIAbortedError) throw error;
      if (error instanceof FinanceApiError) {
        outcome = {
          ok: false,
          code: error.code,
          message:
            error.code === 'VALIDATION'
              ? `O sistema recusou os dados${error.detail ? `: ${error.detail.slice(0, 200)}` : '.'}`
              : error.code === 'NOT_FOUND'
                ? 'Algum item citado (categoria, conta ou cartão) não existe mais.'
                : error.code === 'UNAUTHENTICATED'
                  ? 'Sessão expirada. Entre novamente.'
                  : 'Não consegui concluir agora. Confira se a ação foi criada antes de tentar de novo.',
        };
      } else {
        outcome = { ok: false, code: 'DATA_UNAVAILABLE', message: 'Não consegui concluir agora. Tente novamente.' };
      }
    }

    entity.status = outcome.ok ? 'confirmed' : 'failed';
    entity.resultMessage = outcome.ok ? successMessage : outcome.message;
    entity.resolvedAt = new Date();
    await this.repo.update(
      { id: entity.id, userId: entity.userId },
      { status: entity.status, resultMessage: entity.resultMessage, resolvedAt: entity.resolvedAt },
    );
    this.logger.log(`action ${entity.status} kind=${entity.kind}`);
    return outcome.ok ? { ok: true } : { ok: false, code: outcome.code };
  }
}

/** Texto que o modelo enxerga no histórico para saber o que aconteceu com cada ação. */
export function actionNote(view: AssistantAction): string {
  const statusText: Record<AssistantActionStatus, string> = {
    pending: 'aguardando confirmação do usuário',
    confirmed: 'confirmada e realizada',
    cancelled: 'cancelada pelo usuário',
    failed: 'falhou',
    expired: 'expirada sem confirmação',
  };
  const details = view.fields.map((f) => `${f.label}: ${f.value}`).join('; ');
  return `[Registro do sistema: ação "${view.title}" (${details}) — ${statusText[view.status]}]`;
}
