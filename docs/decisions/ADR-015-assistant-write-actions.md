# ADR-015: Assistant write actions (create expense/income/category/account/card)

Status: accepted · Supersedes the "read-only v1" decision of ADR-014 (opt-in, per user).

## Context

ADR-014 made the chat assistant read-only and required an ADR plus an explicit user
confirmation step for any write. Users asked the assistant to add expenses (and income,
categories, accounts, credit cards) from the conversation.

## Decision

1. **Opt-in, per user, global settings** (`ai.assistant_settings`):
   - `actions_enabled` (default **false**) — "Permitir assistente realizar ações". Off = the write
     tools are not even sent to the model and the prompt keeps the read-only section.
   - `confirm_before_action` (default **true**) — "Confirmar antes de realizar a ação".
2. **Create-only scope**: `create_transaction` (expense/income; single, fixed, installment; account
   or card), `create_category` (root or subcategory), `create_account`, `create_credit_card`.
   No update/delete/pay/transfer. Enforced by a security spec on the tool catalog.
3. **Write tools never execute by themselves.** A tool only `prepare`s the action: Zod validation,
   names resolved (category/account/card ids must belong to the user — checked against the api with
   the user's own token), and the exact api request is built **by the server**.
4. **Server-side confirmation** (not model-controlled). With confirmation on, the prepared action is
   stored in `ai.assistant_actions` (`pending`) and an SSE `action_proposal` event renders a card with
   Confirmar/Cancelar. `POST /chat/actions/:id/confirm|cancel` receive **only the id**; the stored
   request is what gets sent to the api with the user's Bearer. The model cannot flip a flag to skip the
   user. With confirmation off the action is executed right away and recorded as `confirmed`.
5. **Safety rails**: atomic claim (`UPDATE … WHERE status='pending'`) so a double click never creates
   twice; 30-minute expiry; confirm is refused if the user turned actions off meanwhile; per-turn cap
   (5 actions) and duplicate suppression within a turn; ownership by `userId` (other users get 404);
   write failures are recorded as `failed` with a safe message.
6. **Missing information → ask**: the actions prompt section forbids inventing required data
   (amount, category, account/card, bank, brand, limit, days…). Only date (today), icon and color have
   defaults. Validation errors tell the model to ask the user.
7. **Context**: each action becomes a `[Registro do sistema: …]` note in the model history so the model
   knows if it is pending, confirmed, cancelled, failed or expired.
8. Logs: only action kind and status; never payload or values.

## Consequences

- With confirmation off, a prompt-injection that tricks the model into a create call would succeed,
  but is bounded: create-only, ≤5 per turn, user's own data, only when the user opted into both
  "actions on" and "confirmation off". The prompt states that only the user's own request authorizes
  an action and tool/transaction text is data.
- `ai-ms` still has no SQL access to financial data: writes go through the api's public endpoints.
