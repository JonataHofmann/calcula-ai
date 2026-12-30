'use client';

import { Avatar, IconButton, Skeleton } from '@finance/ui';
import { Menu, Settings } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { PeriodSelector } from './period-selector';
import { ThemeToggle } from './theme-toggle';
import { toggleSidebarMobile } from '../store/ui-slice';
import { useAppDispatch } from '../hooks/use-store';
import { usePluggyStatus } from '../features/pluggy-sync/use-pluggy-sync';
import { useSession } from '../features/auth/use-session';

export function Header() {
  const { user, isLoading } = useSession();
  const dispatch = useAppDispatch();
  const router = useRouter();
  const needsAttention = usePluggyStatus().data?.needsAttention === true;

  return (
    <header className="bg-background/80 border-border sticky top-0 z-30 flex h-16 items-center gap-3 border-b px-4 backdrop-blur md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <IconButton
          aria-label="Abrir menu"
          onClick={() => dispatch(toggleSidebarMobile())}
          className="md:hidden"
        >
          <Menu />
        </IconButton>

      </div>

      <div className="hidden shrink-0 justify-center lg:flex">
        <PeriodSelector />
      </div>

      <div className="flex flex-1 items-center justify-end gap-1.5 sm:gap-2">
        <ThemeToggle />
        <IconButton
          aria-label="Configurações"
          onClick={() => router.push('/configuracoes')}
          className="hidden sm:inline-flex"
        >
          <Settings />
        </IconButton>
        {/* <IconButton aria-label="Notificações" dot className="hidden sm:inline-flex">
          <Bell />
        </IconButton> */}

        <span className="bg-border mx-1 hidden h-7 w-px sm:block" aria-hidden="true" />

        {isLoading ? (
          <div className="flex items-center gap-2.5">
            <div className="hidden flex-col items-end gap-1 sm:flex">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="h-9 w-9 rounded-full" />
          </div>
        ) : user ? (
          <div className="flex items-center gap-2.5 pl-1">
            <span className="relative inline-flex">
              <Avatar name={user.name} alt={user.name} size="lg" />
              {needsAttention ? (
                <Link
                  href="/configuracoes"
                  aria-label="Integração Pluggy precisa de atenção"
                  className="bg-warning ring-background focus-visible:ring-focus-ring absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 focus-visible:outline-none"
                />
              ) : null}
            </span>
            <span className="hidden flex-col items-start leading-tight sm:flex">
              <span className="text-text text-sm font-semibold">{user.name}</span>
              {user.email ? <span className="text-text-muted text-xs">{user.email}</span> : null}
            </span>
          </div>
        ) : null}
      </div>
    </header>
  );
}
