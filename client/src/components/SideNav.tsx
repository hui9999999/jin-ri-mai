import {
  Bell,
  Bot,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Search,
  Settings,
  Truck,
} from 'lucide-react';
import type { PlatformHealthMap } from '@shared/types';

export type AppPage = 'ledger' | 'search' | 'ai' | 'alerts' | 'logistics' | 'extension' | 'settings';

interface SideNavProps {
  activePage: AppPage;
  collapsed: boolean;
  groupCount: number;
  unreadAlerts: number;
  inTransitShipments?: number;
  stalledShipments?: number;
  extensionReady: boolean;
  platformStatus: PlatformHealthMap | null;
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
  extensionReady,
  platformStatus,
  onSelectPage,
  onToggleCollapse,
}: SideNavProps) {
  const now = Date.now();
  const entries = platformStatus ? Object.values(platformStatus) : [];
  const hasWarn =
    extensionReady &&
    entries.some(
      (p) => (p.status === 'cooldown' && p.cooldownUntil > now) || p.status === 'needs_login'
    );

  const extDotClass = !extensionReady ? 'is-off' : hasWarn ? 'is-warn' : 'is-ok';
  const extTitle = !extensionReady
    ? '采集通道（未安装扩展）'
    : hasWarn
      ? '采集通道（部分平台冷却或需登录）'
      : '采集通道（三平台正常）';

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
          className={`sidenav-item ${activePage === 'extension' ? 'active' : ''}`}
          onClick={() => onSelectPage('extension')}
          title={extTitle}
        >
          <span className="sidenav-icon-wrap">
            <Plug size={17} />
            <span className={`sidenav-status-dot ${extDotClass}`} />
          </span>
          {!collapsed && <span className="sidenav-label">采集通道</span>}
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
