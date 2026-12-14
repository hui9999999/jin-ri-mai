import {
  Bell,
  Bot,
  LayoutGrid,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  Truck,
} from 'lucide-react';
import { useTheme } from '../theme';

export type AppPage = 'ledger' | 'search' | 'ai' | 'alerts' | 'logistics' | 'settings';

interface SideNavProps {
  activePage: AppPage;
  collapsed: boolean;
  groupCount: number;
  unreadAlerts: number;
  inTransitShipments?: number;
  stalledShipments?: number;
  onSelectPage: (page: AppPage) => void;
  onToggleCollapse: () => void;
}

export function SideNav({
  activePage,
  collapsed,
  groupCount,
  unreadAlerts,
  inTransitShipments = 0,
  stalledShipments = 0,
  onSelectPage,
  onToggleCollapse,
}: SideNavProps) {
  const { effectiveMode, toggleQuickDark } = useTheme();

  const mainNav: Array<{
    key: AppPage;
    label: string;
    icon: typeof LayoutGrid;
    badge?: number;
  }> = [
    { key: 'ledger', label: '关注商品', icon: LayoutGrid, badge: groupCount > 0 ? groupCount : undefined },
    { key: 'search', label: '三平台搜同款', icon: Search },
    { key: 'ai', label: 'AI 选购助手', icon: Bot },
    { key: 'alerts', label: '提醒中心', icon: Bell, badge: unreadAlerts > 0 ? unreadAlerts : undefined },
    {
      key: 'logistics',
      label: '物流中心',
      icon: Truck,
      badge: inTransitShipments > 0 ? inTransitShipments : undefined,
    },
  ];

  return (
    <aside className={`sidenav ${collapsed ? 'collapsed' : ''}`} aria-label="主功能导航">
      <div className="sidenav-brand">
        <div className="brand-mark">今</div>
        {!collapsed && (
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">今日买</div>
          </div>
        )}
      </div>

      <nav className="sidenav-section">
        {mainNav.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.key;
          const isAlertBadge =
            (item.key === 'alerts' && unreadAlerts > 0) ||
            (item.key === 'logistics' && stalledShipments > 0);
          return (
            <button
              key={item.key}
              type="button"
              className={`sidenav-item ${isActive ? 'active' : ''}`}
              onClick={() => onSelectPage(item.key)}
              title={item.label}
            >
              <span className="sidenav-icon-wrap">
                <Icon size={17} />
                {collapsed && isAlertBadge && <span className="sidenav-dot-badge" />}
              </span>
              {!collapsed && <span className="sidenav-label">{item.label}</span>}
              {!collapsed && item.badge !== undefined && (
                <span className={`sidenav-badge num ${isAlertBadge ? 'is-alert' : ''}`}>
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="sidenav-bottom">
        <div className="sidenav-divider" />
        <button
          type="button"
          className="sidenav-item"
          onClick={toggleQuickDark}
          title={effectiveMode === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
          aria-label={effectiveMode === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
        >
          <span className="sidenav-icon-wrap">
            {effectiveMode === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </span>
          {!collapsed && (
            <span className="sidenav-label">
              {effectiveMode === 'dark' ? '浅色模式' : '深色模式'}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`sidenav-item ${activePage === 'settings' ? 'active' : ''}`}
          onClick={() => onSelectPage('settings')}
          title="系统设置"
        >
          <span className="sidenav-icon-wrap">
            <Settings size={17} />
          </span>
          {!collapsed && <span className="sidenav-label">系统设置</span>}
        </button>

        <button
          type="button"
          className="sidenav-collapse-btn"
          onClick={onToggleCollapse}
          title={collapsed ? '展开左侧菜单' : '收起左侧菜单'}
          aria-label={collapsed ? '展开左侧菜单' : '收起左侧菜单'}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          {!collapsed && <span>收起菜单</span>}
        </button>
      </div>
    </aside>
  );
}
