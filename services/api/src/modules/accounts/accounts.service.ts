import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import {
  isBankId,
  isColorToken,
  isIconKey,
  type AccountOverview,
  type AccountsOverviewQuery,
  type AccountsOverviewResponse,
  type CreateAccountInput,
  type UpdateAccountInput,
} from '@finance/contracts';
import { AccountEntity } from './entities/account.entity';
import { TransactionEntity } from '../transactions/entities/transaction.entity';
import { fromCents, toCents } from '../transactions/recurrence';
import { AccountResponseDto } from './dto/account-response.dto';
import { AccountConverter } from './converters/account.converter';
import { AccountNotFoundError, InvalidAccountError } from './accounts.types';

/**
 * All business logic for the accounts module. Persistence is accessed exclusively
 * via the injected TypeORM repository (FR-008, FR-009); every query is scoped by
 * userId so cross-user rows are invisible (surfaced as 404 upstream).
 */
@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    @InjectRepository(AccountEntity)
    private readonly repo: Repository<AccountEntity>,
    @InjectRepository(TransactionEntity)
    private readonly txRepo: Repository<TransactionEntity>,
  ) {}

  async list(userId: string): Promise<AccountResponseDto[]> {
    this.logger.log(`Listing accounts for user ${userId}`);
    const rows = await this.repo.find({ where: { userId }, order: { createdAt: 'ASC' } });
    this.logger.log(`Listed ${rows.length} account(s) for user ${userId}`);
    return rows.map(AccountConverter.toResponse);
  }

  /** One of the user's accounts; another user's (or missing) account is a 404. Used for ownership checks. */
  async get(userId: string, id: string): Promise<AccountResponseDto> {
    const entity = await this.repo.findOne({ where: { id, userId } });
    if (!entity) {
      this.logger.warn(`Account ${id} not found for user ${userId}`);
      throw new AccountNotFoundError(id);
    }
    return AccountConverter.toResponse(entity);
  }

  /**
   * Read-only overview per account for the assistant (T040 definition, also recorded in
   * specs/010-family-finance-ai-chat/contracts/http-endpoints.md).
   *
   * `position` = cash actually moved: sum of signed amounts (income +, expense -) of the account's PAID
   * transactions whose effective date (fallback: due date) is <= `asOf`, using `effectiveAmount ?? amount`.
   * Accounts have no opening balance, so position starts from zero. It is the cumulative form of the
   * dashboard rule (sum(income) - sum(expense) of `amount`), restricted to settled rows.
   * `pendingIncome/ExpenseThisMonth` = still-pending transactions due in `asOf`'s UTC month; they are
   * never part of `position`. Card lines (no accountId) are ignored.
   */
  async getOverview(
    userId: string,
    query: AccountsOverviewQuery,
    now: Date = new Date(),
  ): Promise<AccountsOverviewResponse> {
    this.logger.log(`Building accounts overview for user ${userId}`);
    const asOf = query.asOf ? new Date(query.asOf) : now;
    const monthStart = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() + 1, 1) - 1);

    const accounts = await this.repo.find({ where: { userId }, order: { createdAt: 'ASC' } });
    if (accounts.length === 0) return { accounts: [] };

    const [settled, pending] = await Promise.all([
      this.txRepo.find({ where: { userId, status: 'paid' } }),
      this.txRepo.find({
        where: { userId, status: 'pending', dueDate: Between(monthStart, monthEnd) },
      }),
    ]);

    const overview = accounts.map((account): AccountOverview => {
      let position = 0;
      for (const t of settled) {
        if (t.accountId !== account.id) continue;
        if ((t.effectiveDate ?? t.dueDate).getTime() > asOf.getTime()) continue;
        const cents = toCents(t.effectiveAmount ?? t.amount);
        position += t.type === 'income' ? cents : -cents;
      }
      let pendingIncome = 0;
      let pendingExpense = 0;
      for (const t of pending) {
        if (t.accountId !== account.id) continue;
        if (t.type === 'income') pendingIncome += toCents(t.amount);
        else pendingExpense += toCents(t.amount);
      }
      return {
        id: account.id,
        name: account.name,
        bankId: account.bankId,
        position: fromCents(position),
        pendingIncomeThisMonth: fromCents(pendingIncome),
        pendingExpenseThisMonth: fromCents(pendingExpense),
      };
    });
    return { accounts: overview };
  }

  async create(userId: string, input: CreateAccountInput): Promise<AccountResponseDto> {
    this.logger.log(`Creating account "${input.name}" for user ${userId}`);
    const name = this.assertName(input.name);
    this.assertCatalog(input.bankId, input.icon, input.color);

    const now = new Date();
    const entity = this.repo.create({
      id: randomUUID(),
      userId,
      name,
      bankId: input.bankId,
      icon: input.icon,
      color: input.color,
      createdAt: now,
      updatedAt: now,
    });
    await this.repo.insert(entity);
    this.logger.log(`Created account ${entity.id} for user ${userId}`);
    return AccountConverter.toResponse(entity);
  }

  async update(userId: string, id: string, input: UpdateAccountInput): Promise<AccountResponseDto> {
    this.logger.log(`Updating account ${id} for user ${userId}`);
    const entity = await this.repo.findOne({ where: { id, userId } });
    if (!entity) {
      this.logger.warn(`Account ${id} not found for user ${userId}`);
      throw new AccountNotFoundError(id);
    }

    if (input.name !== undefined) entity.name = this.assertName(input.name);
    if (input.bankId !== undefined) {
      if (!isBankId(input.bankId)) throw new InvalidAccountError(`Unknown bank: ${input.bankId}`);
      entity.bankId = input.bankId;
    }
    if (input.icon !== undefined) {
      if (!isIconKey(input.icon)) throw new InvalidAccountError(`Unknown icon: ${input.icon}`);
      entity.icon = input.icon;
    }
    if (input.color !== undefined) {
      if (!isColorToken(input.color)) throw new InvalidAccountError(`Unknown color: ${input.color}`);
      entity.color = input.color;
    }
    entity.updatedAt = new Date();

    await this.repo.save(entity);
    this.logger.log(`Updated account ${id} for user ${userId}`);
    return AccountConverter.toResponse(entity);
  }

  /** Number of transactions linked to this account (for the delete confirmation). */
  async countTransactions(userId: string, id: string): Promise<number> {
    return this.txRepo.count({ where: { accountId: id, userId } });
  }

  async delete(userId: string, id: string, deleteTransactions = false): Promise<void> {
    this.logger.log(`Deleting account ${id} for user ${userId}`);
    const entity = await this.repo.findOne({ where: { id, userId } });
    if (!entity) {
      this.logger.warn(`Account ${id} not found for user ${userId}`);
      throw new AccountNotFoundError(id);
    }
    // Optionally cascade the account's transactions; otherwise they are kept (unlinked).
    if (deleteTransactions) {
      const { affected } = await this.txRepo.delete({ accountId: id, userId });
      this.logger.log(`Deleted ${affected ?? 0} transaction(s) of account ${id} for user ${userId}`);
    }
    await this.repo.delete({ id, userId });
    this.logger.log(`Deleted account ${id} for user ${userId}`);
  }

  private assertName(value: string): string {
    const name = value.trim();
    if (name.length === 0) throw new InvalidAccountError('Account name must not be empty');
    return name;
  }

  private assertCatalog(bankId: string, icon: string, color: string): void {
    if (!isBankId(bankId)) throw new InvalidAccountError(`Unknown bank: ${bankId}`);
    if (!isIconKey(icon)) throw new InvalidAccountError(`Unknown icon: ${icon}`);
    if (!isColorToken(color)) throw new InvalidAccountError(`Unknown color: ${color}`);
  }
}
