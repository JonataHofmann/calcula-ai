import { PLUGGY_SYNC_ERROR_CODES } from '@finance/contracts';
import { ApiError } from '../../services/api-client';

/** Traduz erros estáveis da integração Pluggy para mensagens pt-BR. */
export function pluggyErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case PLUGGY_SYNC_ERROR_CODES.invalidCredentials:
        return 'O Pluggy recusou o Client ID ou o Client Secret. Confira as credenciais e tente de novo.';
      case PLUGGY_SYNC_ERROR_CODES.notConfigured:
        return 'Configure suas credenciais do Pluggy antes de continuar.';
      case PLUGGY_SYNC_ERROR_CODES.itemNotFound:
        return 'Item não encontrado no Pluggy. Confira o Item ID.';
      case PLUGGY_SYNC_ERROR_CODES.itemAlreadyRegistered:
        return 'Este item já está cadastrado.';
      case PLUGGY_SYNC_ERROR_CODES.linkConflict:
        return 'Uma das contas ou cartões escolhidos já está vinculado a outra conta do Pluggy.';
      case PLUGGY_SYNC_ERROR_CODES.linkTypeMismatch:
        return 'Tipo incompatível: contas bancárias só vinculam a contas e cartões de crédito só a cartões.';
      case PLUGGY_SYNC_ERROR_CODES.runInProgress:
        return 'Já existe uma importação em andamento.';
    }
    if (error.status === 409) return 'Operação em conflito com o estado atual. Atualize a página e tente de novo.';
  }
  return fallback;
}
