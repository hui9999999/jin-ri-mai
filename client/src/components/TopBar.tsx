import { useEffect, useRef, useState } from 'react';
import { Clock, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import type {
  GroupSummary,
  SearchHistoryEntry,
  SearchRecommendation,
} from '@shared/types';
import { formatYuan } from './PlatformBadge';

interface TopBarProps {
  history: SearchHistoryEntry[];
  recommendations: SearchRecommendation[];
  groups: GroupSummary[];
  onQuickImport: (initialText: string) => void;
  onLiveSearch: (keyword: string) => void;
  onDeleteHistory: (id: string) => void;
  onClearHistory: () => void;
  onSelectGroup: (groupId: string) => void;
}

export function TopBar({
  history,
  recommendations,
  groups,
  onQuickImport,
  onLiveSearch,
  onDeleteHistory,
  onClearHistory,
  onSelectGroup,
}: TopBarProps) {
  const [query, setQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const looksLikeLinkOrShare = /https?:\/\/|[￥¥][a-zA-Z0-9]{6,}|到手价|券后/.test(query);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  const triggerKeywordSearch = (kw: string) => {
    const clean = kw.trim();
    if (!clean) return;
    setQuery(clean);
    setDropdownOpen(false);
    onLiveSearch(clean);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    setDropdownOpen(false);
    if (!trimmed) {
      onQuickImport('');
      return;
    }
    if (looksLikeLinkOrShare) {
      onQuickImport(trimmed);
      setQuery('');
    } else {
      onLiveSearch(trimmed);
    }
  };

  const qLower = query.trim().toLowerCase();
  const filteredHistory = qLower
    ? history.filter((h) => h.keyword.toLowerCase().includes(qLower))
    : history;
  const filteredRecs = qLower
    ? recommendations.filter(
        (r) =>
          r.keyword.toLowerCase().includes(qLower) ||
          r.reason.toLowerCase().includes(qLower)
      )
    : recommendations;
  const matchingGroups = qLower
    ? groups.filter((g) => g.name.toLowerCase().includes(qLower)).slice(0, 4)
    : [];

  return (
    <header className="topbar topbar-slim">
      <div className="omnibox-wrap" ref={wrapRef}>
        <form className="omnibox" onSubmit={handleSubmit}>
          <Search size={15} color="var(--ink-muted)" />
          <input
            type="text"
            value={query}
            onFocus={() => setDropdownOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setDropdownOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setDropdownOpen(false);
            }}
            placeholder="输入商品名一键搜京东/淘宝/拼多多，或粘贴链接/口令录入..."
            aria-label="三平台搜索或链接录入"
          />
          {query && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '2px 4px' }}
              aria-label="清除输入"
              onClick={() => setQuery('')}
            >
              <X size={13} color="var(--ink-muted)" />
            </button>
          )}
          {looksLikeLinkOrShare ? (
            <button type="submit" className="btn btn-primary btn-sm">
              解析并录入
            </button>
          ) : (
            <button type="submit" className="btn btn-primary btn-sm">
              三平台搜同款
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
            onClick={() => onQuickImport(query.trim())}
          >
            <Plus size={14} />
            录入 / 识图
          </button>
        </form>

        {dropdownOpen && !looksLikeLinkOrShare && (
          <div className="omnibox-dropdown" role="listbox" aria-label="历史搜索与个性化推荐">
            {matchingGroups.length > 0 && (
              <div>
                <div className="dropdown-section-head">
                  <span>账本内已有关注商品</span>
                </div>
                <div className="history-chips">
                  {matchingGroups.map((g) => (
                    <div key={g.id} className="history-chip">
                      <button
                        type="button"
                        className="history-chip-btn"
                        onClick={() => {
                          setDropdownOpen(false);
                          onSelectGroup(g.id);
                        }}
                      >
                        {g.name}（{formatYuan(g.lowestNetPrice)}）
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="dropdown-section-head">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Clock size={12} />
                  历史搜索
                </span>
                {history.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '1px 6px', fontSize: 11.5, color: 'var(--ink-muted)' }}
                    onClick={onClearHistory}
                  >
                    <Trash2 size={11} />
                    清空
                  </button>
                )}
              </div>

              {filteredHistory.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '2px 0' }}>
                  {history.length === 0 ? '暂无搜索记录，搜一次后将自动记住' : '无匹配的历史记录'}
                </div>
              ) : (
                <div className="history-chips">
                  {filteredHistory.map((h) => (
                    <div key={h.id} className="history-chip">
                      <button
                        type="button"
                        className="history-chip-btn"
                        onClick={() => triggerKeywordSearch(h.keyword)}
                      >
                        {h.keyword}
                      </button>
                      <button
                        type="button"
                        className="history-chip-del"
                        aria-label={`删除 ${h.keyword}`}
                        onClick={() => onDeleteHistory(h.id)}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="dropdown-section-head">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Sparkles size={12} color="var(--accent-deal)" />
                  猜你想比 · 个性化产品推荐
                </span>
                <span style={{ fontWeight: 400, fontSize: 11.5 }}>
                  基于你的搜索与关注清单
                </span>
              </div>

              {filteredRecs.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  直接按回车键即可三平台并发搜「{query.trim()}」
                </div>
              ) : (
                <div className="rec-grid">
                  {filteredRecs.map((rec) => (
                    <button
                      key={rec.keyword}
                      type="button"
                      className="rec-card"
                      onClick={() => triggerKeywordSearch(rec.keyword)}
                    >
                      <div className="rec-card-top">
                        <span className="rec-card-title">{rec.keyword}</span>
                        <span className="pill pill-deal" style={{ padding: '1px 6px', fontSize: 11 }}>
                          {rec.tag}
                        </span>
                      </div>
                      <div className="rec-card-reason">{rec.reason}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

    </header>
  );
}
