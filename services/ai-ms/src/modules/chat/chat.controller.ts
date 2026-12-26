import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { sendMessageInputSchema, updateAssistantSettingsInputSchema, type AssistantAction, type AssistantSettings, type AuthenticatedUser, type ConversationDetail, type ConversationSummary } from '@finance/contracts';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ChatService } from './chat.service';
import { endSse, startHeartbeat, startSse, writeEvent } from './sse';

/**
 * Chat do assistente financeiro. `userId` vem SOMENTE do JWT (guard global). O corpo das
 * mensagens e as respostas NUNCA são logados — apenas método/rota.
 */
@Controller('chat')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(private readonly chat: ChatService) {}

  // Configurações (persona). Rotas distintas de `conversations/:id`; o corpo NUNCA é logado.
  @Get('settings')
  getSettings(@CurrentUser() user: AuthenticatedUser): Promise<AssistantSettings> {
    this.logger.log('GET /chat/settings');
    return this.chat.getSettings(user);
  }

  @Put('settings')
  saveSettings(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown): Promise<AssistantSettings> {
    const parsed = updateAssistantSettingsInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }
    this.logger.log('PUT /chat/settings');
    return this.chat.saveSettings(user, parsed.data);
  }

  @Delete('settings')
  @HttpCode(204)
  async resetSettings(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    this.logger.log('DELETE /chat/settings');
    await this.chat.resetSettings(user);
  }

  // Confirmar/cancelar ação proposta pelo assistente. Só o id trafega: o conteúdo da ação foi
  // montado e gravado pelo servidor. Nunca loga corpo.
  @Post('actions/:id/confirm')
  @HttpCode(200)
  async confirmAction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ): Promise<AssistantAction> {
    this.logger.log('POST /chat/actions/:id/confirm');
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    return this.chat.confirmAction(user, id, bearer);
  }

  @Post('actions/:id/cancel')
  @HttpCode(200)
  cancelAction(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string): Promise<AssistantAction> {
    this.logger.log('POST /chat/actions/:id/cancel');
    return this.chat.cancelAction(user, id);
  }

  @Get('conversations')
  list(@CurrentUser() user: AuthenticatedUser): Promise<ConversationSummary[]> {
    this.logger.log('GET /chat/conversations');
    return this.chat.listConversations(user);
  }

  @Post('conversations')
  create(@CurrentUser() user: AuthenticatedUser): Promise<ConversationSummary> {
    this.logger.log('POST /chat/conversations');
    return this.chat.createConversation(user);
  }

  @Get('conversations/:id')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ConversationDetail> {
    this.logger.log('GET /chat/conversations/:id');
    return this.chat.getConversation(user, id);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    this.logger.log('DELETE /chat/conversations/:id');
    await this.chat.deleteConversation(user, id);
  }

  @Post('conversations/:id/messages')
  async send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const parsed = sendMessageInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'VALIDATION',
        message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }
    this.logger.log('POST /chat/conversations/:id/messages');

    let prepared;
    try {
      prepared = await this.chat.prepareTurn(user, id, parsed.data);
    } catch (error) {
      const retry = error instanceof HttpException ? (error.getResponse() as { retryAfterSeconds?: number }) : undefined;
      if (retry?.retryAfterSeconds) res.setHeader('Retry-After', String(retry.retryAfterSeconds));
      throw error;
    }

    // Cliente desconectou/parou → aborta o agente (e a chamada ao modelo); a resposta parcial é salva.
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });

    startSse(res);
    const stopHeartbeat = startHeartbeat(res);
    try {
      const bearer = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      await this.chat.executeTurn(prepared, user, bearer, abort.signal, (e) => writeEvent(res, e));
    } finally {
      stopHeartbeat();
      endSse(res);
    }
  }
}
