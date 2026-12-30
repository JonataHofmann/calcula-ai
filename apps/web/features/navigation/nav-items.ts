import {
  CreditCard,
  FileClock,
  FileUp,
  Landmark,
  LayoutDashboard,
  Receipt,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Tags,
  TrendingDown,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Marca o item com um selo (ex.: integração Pluggy precisa de atenção). */
  badge?: 'attention';
}

export const NAV_ITEMS: NavItem[] = [
  { label: 'Visão Geral', href: '/', icon: LayoutDashboard },
  { label: 'Previsão de Despesas', href: '/previsao-despesas', icon: TrendingDown },
  { label: 'Transações', href: '/transacoes', icon: Receipt },
  { label: 'Contas', href: '/contas', icon: Wallet },
  { label: 'Cartões', href: '/cartoes', icon: CreditCard },
  { label: 'Categorias', href: '/categorias', icon: Tags },
  // { label: 'Orçamentos', href: '/orcamentos', icon: PiggyBank },
  // { label: 'Metas', href: '/metas', icon: Target },
  { label: 'Assistente', href: '/assistente', icon: Sparkles },
  { label: 'Importar Fatura', href: '/importar-fatura', icon: FileUp },
  { label: 'Bancos', href: '/bancos', icon: Landmark },
  { label: 'Transações Importadas', href: '/transacoes-importadas', icon: FileClock },
  { label: 'Configurações Globais', href: '/configuracoes-globais', icon: SlidersHorizontal },
  { label: 'Configurações', href: '/configuracoes', icon: Settings, badge: 'attention' },
];
