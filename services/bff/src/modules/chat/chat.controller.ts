import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  sendMessageInputSchema,
  updateAssistantSettingsInputSchema,
  type AssistantAction,
  type AssistantSettings,
  type ConversationDetail,
  type ConversationSummary,
} from '@finance/contracts';
import type { Request, Response } from 'express';
import { ChatService } from './chat.service';
import { UpstreamError } from '../../common/upstream-error';
import type { Session } from '../auth/session/session.store';

type SessionRequest = Request & { session?: Session };

function tokenOf(req: SessionRequest): string {
  return (req.session as Session).tokens.accessToken;
}

/** Configurações do assistente (persona, modelo, ações). Controller próprio: rota `chat/settings`. */
@Controller('chat/settings')
export class ChatSettingsController {
  private readonly logger = new Logger(ChatSettingsController.name);

  constructor(private readonly service: ChatService) {}

  @Get()
  get(@Req() req: SessionRequest): Promise<AssistantSettings> {
    this.logger.log('GET /chat/settings');
    return this.service.getSettings(tokenOf(req));
  }

  @Put()
  save(@Req() req: SessionRequest, @Body() body: unknown): Promise<AssistantSettings> {
    const parsed = updateAssistantSettingsInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: parsed.error.issues[0]?.message ?? 'Configurações inválidas',
      });
    }
    this.logger.log('PUT /chat/settings');
    return this.service.saveSettings(tokenOf(req), parsed.data);
  }

  @Delete()
  @HttpCode(204)
  reset(@Req() req: SessionRequest): Promise<void> {
    this.logger.log('DELETE /chat/settings');
    return this.service.resetSettings(tokenOf(req));
  }
}

/** Confirmação/cancelamento de ações do assistente (criar despesa etc.). Sem corpo: só o id. */
@Controller('chat/actions')
export class ChatActionsController {
  private readonly logger = new Logger(ChatActionsController.name);

  constructor(private readonly service: ChatService) {}

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@Req() req: SessionRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<AssistantAction> {
    this.logger.log('POST /chat/actions/:id/confirm');
    return this.service.confirmAction(tokenOf(req), id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Req() req: SessionRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<AssistantAction> {
    this.logger.log('POST /chat/actions/:id/cancel');
    return this.service.cancelAction(tokenOf(req), id);
  }
}

@Controller('chat/conversations')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(private readonly service: ChatService) {}

  @Get()
  list(@Req() req: SessionRequest): Promise<ConversationSummary[]> {
    this.logger.log('GET /chat/conversations');
    return this.service.listConversations(tokenOf(req));
  }

  @Post()
  @HttpCode(201)
  create(@Req() req: SessionRequest): Promise<ConversationSummary> {
    this.logger.log('POST /chat/conversations');
    return this.service.createConversation(tokenOf(req));
  }

  @Get(':id')
  get(
    @Req() req: SessionRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ConversationDetail> {
    this.logger.log('GET /chat/conversations/:id');
    return this.service.getConversation(tokenOf(req), id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(
    @Req() req: SessionRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    this.logger.log('DELETE /chat/conversations/:id');
    return this.service.deleteConversation(tokenOf(req), id);
  }

  /** SSE. Erros pré-stream (validação, 404/409/429 do ai-ms) saem como JSON `{code,message}`. */
  @Post(':id/messages')
  async send(
    @Req() req: SessionRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const parsed = sendMessageInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: parsed.error.issues[0]?.message ?? 'Mensagem inválida',
      });
    }

    this.logger.log('POST /chat/conversations/:id/messages');
    try {
      await this.service.streamMessage(tokenOf(req), id, parsed.data, res);
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      if (error instanceof UpstreamError && error.upstreamBody && typeof error.upstreamBody === 'object') {
        if (error.retryAfter) res.setHeader('Retry-After', error.retryAfter);
        res.status(error.getStatus()).json(error.upstreamBody);
        return;
      }
      throw error;
    }
  }
}
