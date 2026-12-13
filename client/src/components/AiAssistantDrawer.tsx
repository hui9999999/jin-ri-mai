import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  BookmarkCheck,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CloudSun,
  CornerDownRight,
  Database,
  ExternalLink,
  Globe,
  ImagePlus,
  Loader2,
  LocateFixed,
  MapPin,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  USER_MEMORY_CATEGORY_LABELS,
  type AiGuideStep,
  type AiSession,
  type GlobalAiMessage,
  type GroupSummary,
  type UserMemory,
  type UserMemoryCategory,
  type WeatherSnapshot,
} from '@shared/types';
import { cleanKeywordForGroupName, resolveNoteTarget } from '@shared/noteTarget';
import { api } from '../api';
import { formatYuan } from './PlatformBadge';

interface AiAssistantDrawerProps {
  open: boolean;
  mode?: 'drawer' | 'page';
  groups: GroupSummary[];
  activeGroupId: string | null;
  activeGroupName: string | null;
  quickAskRequest?: { groupId: string; seq: number; prompt?: string } | null;
  onConsumeQuickAsk?: () => void;
  onClose?: () => void;
  onSearchKeyword: (keyword: string) => void;
  onOpenSettings: () => void;
  onSaveConclusionToGroup?: (groupId: string, noteText: string) => Promise<void>;
  onCreateGroupWithConclusion?: (
    groupName: string,
    noteText: string
  ) => Promise<{ groupId: string; groupName: string }>;
  onSelectGroup?: (groupId: string) => void;
}

function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('图片内容为空'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxSide = 1400;
        let { width, height } = img;
        if (width <= maxSide && height <= maxSide) {
          resolve(rawDataUrl);
          return;
        }
        const scale = maxSide / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

const GENERAL_STARTER_PROMPT_POOL: string[] = [
  `${new Date().getFullYear()}年 3000~4500 元手机买哪款最香？看重续航和护眼屏`,
  '预算 5000 左右想买轻薄本，不知道买哪款、16G 还是 32G？',
  '想买个能上飞机的充电宝，1万还是2万毫安、多少瓦快充合适？',
  '日常通勤买降噪耳机，预算 1500 内选哪款性价比最高？',
  '预算 400 内想要高速吹风机，买平替还是加钱上戴森？',
  '桌面外接 4K 显示器怎么选？27寸 IPS 和 MiniLED 差别大吗？',
  '预算 1000 左右人体工学椅推荐，久坐腰不酸重点看哪些参数？',
  '想买全自动扫拖机器人，预算 3000 内哪款避障和自清洁最省心？',
  '机械键盘日常办公+轻度游戏，预算 300~600 选哪把合适？',
  '租房党买空气净化器，预算 1000 内耗材最省钱的是哪几款？',
  '想给父母买智能手表监测心率血压，预算 1500 内选华为还是小米？',
  '家用半自动/全自动咖啡机怎么挑？预算 2000 左右新手不踩坑款',
  '护颈记忆棉枕头总是买错高度，侧睡和仰睡该怎么挑支撑度？',
  '家里千兆宽带想换 WiFi7 路由器，预算 300~500 穿墙稳定推荐哪款？',
  '电动牙刷买声波还是旋转式？预算 300 内替换刷头成本低的有哪款？',
  '学生党平板推荐：预算 2500~3500 记笔记兼顾追剧选哪台？',
  '想配一套 6000 元左右游戏主机/笔记本，现在显卡选哪个档位划算？',
  '大容量空气炸锅怎么选才不粘易洗？可视窗口+金属内胆推荐哪款？',
];

function pickStarterPrompts(groups: GroupSummary[], exclude: string[] = []): string[] {
  const personalized: string[] = [];
  if (groups.length > 0) {
    const shuffledGroups = [...groups].sort(() => Math.random() - 0.5);
    const g1 = shuffledGroups[0];
    if (g1) {
      personalized.push(
        `帮我分析关注清单里的「${g1.name.slice(0, 16)}」，同价位还有哪些更值得对比的新款替代？`
      );
    }
    const g2 = shuffledGroups[1];
    if (g2) {
      personalized.push(
        `我想买「${g2.name.slice(0, 16)}」这类产品，挑选时最容易被忽略的参数坑点是什么？`
      );
    }
  }

  const excludeSet = new Set(exclude);
  const freshGeneral = GENERAL_STARTER_PROMPT_POOL.filter((p) => !excludeSet.has(p)).sort(
    () => Math.random() - 0.5
  );
  const freshPersonalized = personalized.filter((p) => !excludeSet.has(p));

  const picked: string[] = [];
  if (freshPersonalized.length > 0 && Math.random() < 0.7) {
    picked.push(freshPersonalized[0]);
  }
  for (const p of freshGeneral) {
    if (picked.length >= 4) break;
    if (!picked.includes(p)) picked.push(p);
  }
  if (picked.length < 4) {
    for (const p of GENERAL_STARTER_PROMPT_POOL) {
      if (picked.length >= 4) break;
      if (!picked.includes(p)) picked.push(p);
    }
  }
  return picked;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return <code key={i}>{tok.slice(1, -1)}</code>;
    }
    return <Fragment key={i}>{tok}</Fragment>;
  });
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  if (!line.includes('|')) return false;
  const cells = splitTableRow(line);
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((c) => {
    if (c.startsWith(':') && c.endsWith(':')) return 'center';
    if (c.endsWith(':')) return 'right';
    return 'left';
  });
}

function RenderMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  const lines = (text || '').split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (!listType || listItems.length === 0) return;
    const Tag = listType;
    blocks.push(
      <Tag key={`${keyPrefix}_list`}>
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInlineMarkdown(item)}</li>
        ))}
      </Tag>
    );
    listType = null;
    listItems = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flushList(`b_${i}`);
      continue;
    }

    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1].trim())
    ) {
      flushList(`tbl_${i}`);
      const startIdx = i;
      const headers = splitTableRow(line);
      const aligns = parseTableAlignments(lines[i + 1].trim());
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (
          !rowLine ||
          !rowLine.includes('|') ||
          /^#{1,4}\s+/.test(rowLine) ||
          /^[-*•]\s+/.test(rowLine) ||
          /^\d+[.、]\s+/.test(rowLine)
        ) {
          break;
        }
        const cells = splitTableRow(rowLine);
        const normalized: string[] = [];
        for (let c = 0; c < headers.length; c++) {
          normalized.push(cells[c] ?? '');
        }
        rows.push(normalized);
        i++;
      }
      i--;

      blocks.push(
        <div key={`tbl_${startIdx}`} className="ai-md-table-wrap">
          <table className="ai-md-table">
            <thead>
              <tr>
                {headers.map((cell, ci) => (
                  <th key={ci} style={{ textAlign: aligns[ci] || 'left' }}>
                    {renderInlineMarkdown(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci} style={{ textAlign: aligns[ci] || 'left' }}>
                      {renderInlineMarkdown(row[ci] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^[-*_]{3,}$/.test(line)) {
      flushList(`hr_${i}`);
      blocks.push(<hr key={`hr_${i}`} className="ai-md-hr" />);
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushList(`q_${i}`);
      blocks.push(
        <blockquote key={`q_${i}`} className="ai-md-quote">
          {renderInlineMarkdown(quoteMatch[1])}
        </blockquote>
      );
      continue;
    }

    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      flushList(`h_${i}`);
      blocks.push(<h3 key={`h_${i}`}>{renderInlineMarkdown(headingMatch[1])}</h3>);
      continue;
    }

    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listType === 'ol') flushList(`ol_${i}`);
      listType = 'ul';
      listItems.push(ulMatch[1]);
      continue;
    }

    const olMatch = line.match(/^\d+[.、]\s+(.+)$/);
    if (olMatch) {
      if (listType === 'ul') flushList(`ul_${i}`);
      listType = 'ol';
      listItems.push(olMatch[1]);
      continue;
    }

    flushList(`p_${i}`);
    blocks.push(<p key={`p_${i}`}>{renderInlineMarkdown(line)}</p>);
  }

  flushList('end');

  return (
    <div className="ai-md">
      {blocks}
      {streaming && <span className="stream-cursor" aria-hidden="true" />}
    </div>
  );
}

function StepIcon({ icon, status }: { icon: AiGuideStep['icon']; status: AiGuideStep['status'] }) {
  if (status === 'running') {
    return <Loader2 size={13} className="spin" color="var(--accent-deal)" />;
  }
  if (icon === 'search') return <Search size={13} />;
  if (icon === 'ledger') return <Database size={13} />;
  if (icon === 'globe') return <Globe size={13} />;
  if (icon === 'brain') return <Brain size={13} />;
  return <Check size={13} color="var(--accent-deal)" />;
}

function StepList({ steps }: { steps: AiGuideStep[] }) {
  if (!steps || steps.length === 0) return null;
  return (
    <div className="ai-steps">
      {steps.map((s) => (
        <div key={s.id} className={`ai-step-row ${s.status === 'running' ? 'is-running' : ''}`}>
          <StepIcon icon={s.icon} status={s.status} />
          <span className="ai-step-label">{s.label}</span>
          {s.detail && <span className="ai-step-detail">· {s.detail}</span>}
        </div>
      ))}
    </div>
  );
}

function ThinkingBlock({
  thinking,
  expanded,
  streaming,
  durationMs,
  onToggle,
}: {
  thinking: string;
  expanded: boolean;
  streaming?: boolean;
  durationMs: number | null;
  onToggle: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const stickBottomRef = useRef(true);

  useEffect(() => {
    if (streaming && expanded) {
      stickBottomRef.current = true;
    }
  }, [streaming, expanded]);

  useEffect(() => {
    if (expanded && streaming && stickBottomRef.current && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [thinking, streaming, expanded]);

  if (!thinking && !streaming) return null;
  const secLabel = durationMs !== null ? ` (${(durationMs / 1000).toFixed(1)}s)` : '';
  return (
    <div className="ai-think-box">
      <button type="button" className="ai-think-head" onClick={onToggle}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {streaming ? (
            <Loader2 size={13} className="spin" color="var(--accent-deal)" />
          ) : (
            <Brain size={13} color="var(--accent-deal)" />
          )}
          {streaming ? `深度思考中...${secLabel}` : `已深度思考${secLabel}`}
        </span>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {expanded && (
        <div
          ref={bodyRef}
          className={`ai-think-body ${streaming ? 'is-streaming' : 'is-history'}`}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickBottomRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {thinking || '正在整合平台报价、预算与配置边界...'}
          {streaming && !thinking ? null : streaming ? <span className="stream-cursor" /> : null}
        </div>
      )}
    </div>
  );
}

function formatShortGroupName(name: string, maxLen = 16): string {
  const trimmed = name.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}…`;
}

function buildNoteExcerpt(content: string): string {
  return `【AI 结论 · ${new Date().toLocaleDateString('zh-CN')}】\n${content.trim().slice(0, 1200)}`;
}

interface StreamDraftState {
  steps: AiGuideStep[];
  thinking: string;
  content: string;
  startedAt: number;
  elapsedMs: number;
}

export function AiAssistantDrawer({
  open,
  mode = 'drawer',
  groups,
  activeGroupId,
  activeGroupName,
  quickAskRequest,
  onConsumeQuickAsk,
  onClose,
  onSearchKeyword,
  onOpenSettings,
  onSaveConclusionToGroup,
  onCreateGroupWithConclusion,
  onSelectGroup,
}: AiAssistantDrawerProps) {
  const [sessions, setSessions] = useState<AiSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const [memories, setMemories] = useState<UserMemory[]>([]);
  const [showMemoryPanel, setShowMemoryPanel] = useState(false);
  const [newMemCategory, setNewMemCategory] = useState<UserMemoryCategory>('platform_member');
  const [newMemContent, setNewMemContent] = useState('');
  const [summaryExpanded, setSummaryExpanded] = useState(false);

  const [messages, setMessages] = useState<GlobalAiMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streamDraft, setStreamDraft] = useState<StreamDraftState | null>(null);
  const [streamThinkingExpanded, setStreamThinkingExpanded] = useState(true);
  const userToggledStreamThinkingRef = useRef(false);
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [errorTip, setErrorTip] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [enableWebSearch, setEnableWebSearch] = useState(true);
  const [userCity, setUserCity] = useState('');
  const [enableWeatherContext, setEnableWeatherContext] = useState(true);
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherPopoverOpen, setWeatherPopoverOpen] = useState(false);
  const [cityDraft, setCityDraft] = useState('');
  const [detectingCity, setDetectingCity] = useState(false);
  const [locationHint, setLocationHint] = useState<{ text: string; warn?: boolean } | null>(null);
  const [sourcesExpandedMap, setSourcesExpandedMap] = useState<Record<string, boolean>>({});
  const [savedMsgNotes, setSavedMsgNotes] = useState<
    Record<string, { groupId: string; groupName: string }>
  >({});
  const [notePickerMsgId, setNotePickerMsgId] = useState<string | null>(null);
  const [notePickerGroupId, setNotePickerGroupId] = useState('');
  const [notePickerNewName, setNotePickerNewName] = useState('');
  const [savingNoteMsgId, setSavingNoteMsgId] = useState<string | null>(null);
  const [starterPrompts, setStarterPrompts] = useState<string[]>(() => pickStarterPrompts(groups));

  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const latestUserMsgRef = useRef<HTMLDivElement | null>(null);
  const [pendingAnchorScroll, setPendingAnchorScroll] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const weatherWrapRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const quickAskGroupRef = useRef<string | null>(null);
  const switchSeqRef = useRef(0);
  const sendingRef = useRef(false);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const enabledMemoryCount = memories.filter((m) => m.enabled).length;

  useEffect(() => {
    if (!weatherPopoverOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (weatherWrapRef.current && !weatherWrapRef.current.contains(e.target as Node)) {
        setWeatherPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWeatherPopoverOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [weatherPopoverOpen]);

  const loadWeatherForCity = async (city: string, force = false) => {
    const clean = city.trim();
    if (!clean) {
      setWeather(null);
      return;
    }
    setWeatherLoading(true);
    try {
      const res = await api.getWeather(clean, force);
      if (res.ok && res.weather) {
        setWeather(res.weather);
      } else {
        setWeather(null);
        if (res.error) setLocationHint({ text: res.error, warn: true });
      }
    } catch {
      setWeather(null);
    } finally {
      setWeatherLoading(false);
    }
  };

  const applyWeatherCity = async (rawCity: string, nextEnabled = true) => {
    const clean = rawCity.trim();
    setLocationHint(null);
    const saved = await api.updateSettings({
      userCity: clean,
      enableWeatherContext: nextEnabled,
    });
    const savedCity = saved.settings.userCity;
    setUserCity(savedCity);
    setCityDraft(savedCity);
    setEnableWeatherContext(saved.settings.enableWeatherContext);
    if (savedCity && saved.settings.enableWeatherContext) {
      await loadWeatherForCity(savedCity);
    } else {
      setWeather(null);
    }
  };

  const handleToggleWeatherEnabled = async (nextEnabled: boolean) => {
    setLocationHint(null);
    setEnableWeatherContext(nextEnabled);
    await api.updateSettings({ enableWeatherContext: nextEnabled });
    if (nextEnabled && userCity.trim()) {
      await loadWeatherForCity(userCity.trim());
    }
  };

  const handleDetectWeatherCity = async () => {
    setDetectingCity(true);
    setLocationHint(null);
    try {
      const res = await api.detectLocation();
      if (res.ok && res.city) {
        if (res.isProxySuspected) {
          setLocationHint({
            text: `检测到 IP 位于海外（${res.countryCode || ''} ${res.city}），可能开启了代理，建议手动输入国内常驻城市`,
            warn: true,
          });
        } else {
          const saved = await api.updateSettings({
            userCity: res.city,
            enableWeatherContext: true,
          });
          setUserCity(saved.settings.userCity);
          setCityDraft(saved.settings.userCity);
          setEnableWeatherContext(true);
          if (res.weather) {
            setWeather(res.weather);
          } else {
            await loadWeatherForCity(saved.settings.userCity);
          }
          setLocationHint({ text: `已识别并保存常驻城市：${saved.settings.userCity}` });
        }
      } else {
        setLocationHint({
          text: res.error || '自动识别失败，请手动输入常驻城市',
          warn: true,
        });
      }
    } catch {
      setLocationHint({ text: '自动识别超时，请手动输入常驻城市', warn: true });
    } finally {
      setDetectingCity(false);
    }
  };

  useEffect(() => {
    if (!open) {
      quickAskGroupRef.current = null;
      return;
    }
    let cancelled = false;
    setPendingImage(null);
    setSummaryExpanded(false);
    setNotePickerMsgId(null);
    setWeatherPopoverOpen(false);
    setLocationHint(null);
    setStarterPrompts((prev) => pickStarterPrompts(groups, prev));
    void Promise.all([api.listAiSessions(), api.listUserMemories(), api.getSettings()]).then(
      async ([sessRes, memRes, settingsRes]) => {
        if (cancelled) return;
        setSessions(sessRes.sessions);
        setMemories(memRes.memories);
        const sCity = (settingsRes.settings.userCity || '').trim();
        const sEnabled = settingsRes.settings.enableWeatherContext;
        setUserCity(sCity);
        setCityDraft(sCity);
        setEnableWeatherContext(sEnabled);
        if (sCity && sEnabled) {
          void loadWeatherForCity(sCity);
        } else {
          setWeather(null);
        }
        const preferred =
          sessRes.sessions.find((s) => s.id === activeSessionId) || sessRes.sessions[0] || null;
        if (preferred) {
          setActiveSessionId(preferred.id);
          if (!quickAskGroupRef.current) {
            setSelectedGroupId(preferred.boundGroupId ?? '');
          }
          const msgRes = await api.listAiSessionMessages(preferred.id);
          if (cancelled) return;
          stickToBottomRef.current = true;
          setMessages(msgRes.messages);
        } else {
          setActiveSessionId(null);
          if (!quickAskGroupRef.current) {
            setSelectedGroupId('');
          }
          setMessages([]);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(() => {
      setStreamDraft((prev) =>
        prev ? { ...prev, elapsedMs: Date.now() - prev.startedAt } : null
      );
    }, 200);
    return () => clearInterval(timer);
  }, [sending]);

  useEffect(() => {
    if (open && stickToBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: sending ? 'auto' : 'smooth' });
    }
  }, [messages, streamDraft?.content, open, sending]);

  useEffect(() => {
    if (pendingAnchorScroll <= 0 || !open) return;
    const id = requestAnimationFrame(() => {
      latestUserMsgRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(id);
  }, [pendingAnchorScroll, open]);

  useEffect(() => {
    if (!open || stickToBottomRef.current) return;
    const el = scrollBoxRef.current;
    if (!el) return;
    setShowScrollBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 80);
  }, [messages.length, streamDraft?.content, streamDraft?.steps.length, open]);

  useEffect(() => {
    if (!open && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, [open]);

  useEffect(() => {
    if (!quickAskRequest?.groupId) return;
    quickAskGroupRef.current = quickAskRequest.groupId;
    setSelectedGroupId(quickAskRequest.groupId);
    if (quickAskRequest.prompt) {
      setInput(quickAskRequest.prompt);
    }
    onConsumeQuickAsk?.();
  }, [quickAskRequest, onConsumeQuickAsk]);

  if (!open) return null;

  const isPage = mode === 'page';

  const handleScroll = () => {
    const el = scrollBoxRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = dist < 80;
    stickToBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom);
  };

  const scrollToBottom = () => {
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const stopStreaming = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  };

  const handlePickedImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorTip('请选择 PNG/JPG/WebP 等图片文件');
      return;
    }
    try {
      const compressed = await compressImageFile(file);
      setPendingImage(compressed);
      setErrorTip(null);
    } catch (err) {
      setErrorTip(err instanceof Error ? err.message : '图片处理失败');
    }
  };

  const handleSwitchSession = async (sess: AiSession) => {
    if (sendingRef.current || sending) return;
    quickAskGroupRef.current = null;
    const seq = ++switchSeqRef.current;
    setActiveSessionId(sess.id);
    setSelectedGroupId(sess.boundGroupId ?? '');
    setPendingImage(null);
    setErrorTip(null);
    setSummaryExpanded(false);
    setShowMemoryPanel(false);
    setExpandedMap({});
    setNotePickerMsgId(null);
    const res = await api.listAiSessionMessages(sess.id);
    if (switchSeqRef.current !== seq) return;
    stickToBottomRef.current = true;
    setMessages(res.messages);
  };

  const handleCreateNewSession = async () => {
    if (sendingRef.current || sending) return;
    quickAskGroupRef.current = null;
    switchSeqRef.current++;
    const res = await api.createAiSession({ title: '新对话', boundGroupId: null });
    setSessions(res.sessions);
    setActiveSessionId(res.session.id);
    setSelectedGroupId('');
    setMessages([]);
    setPendingImage(null);
    setErrorTip(null);
    setSummaryExpanded(false);
    setShowMemoryPanel(false);
    setExpandedMap({});
    setNotePickerMsgId(null);
    setStarterPrompts((prev) => pickStarterPrompts(groups, prev));
  };

  const handleDeleteSession = async (id: string) => {
    if (sending) return;
    const res = await api.deleteAiSession(id);
    setSessions(res.sessions);
    if (activeSessionId === id) {
      const next = res.sessions[0] || null;
      if (next) {
        await handleSwitchSession(next);
      } else {
        setActiveSessionId(null);
        setSelectedGroupId('');
        setMessages([]);
      }
    }
  };

  const handleCommitRename = async (id: string) => {
    const cleanTitle = editingTitle.trim();
    setEditingSessionId(null);
    if (!cleanTitle) return;
    const res = await api.updateAiSession(id, { title: cleanTitle });
    setSessions(res.sessions);
  };

  const handleRevokeSavedMemory = async (messageId: string, memoryId: string) => {
    const res = await api.deleteUserMemory(memoryId);
    setMemories(res.memories);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.savedMemories
          ? { ...m, savedMemories: m.savedMemories.filter((sm) => sm.id !== memoryId) }
          : m
      )
    );
  };

  const handleAddManualMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newMemContent.trim();
    if (!clean) return;
    const res = await api.createUserMemory({ category: newMemCategory, content: clean });
    setMemories(res.memories);
    setNewMemContent('');
  };

  const sendQuestion = async (text: string, overrideGroupId?: string | null) => {
    const clean = text.trim();
    const imageToSend = pendingImage;
    if ((!clean && !imageToSend) || sendingRef.current || sending) return;
    sendingRef.current = true;
    setSending(true);
    setErrorTip(null);
    quickAskGroupRef.current = null;

    const displayQuestion =
      clean ||
      '请识别这张商品图片/参数图，分析配置与性价比，并推荐可去三平台比价的具体型号。';
    const effectiveGroupId =
      overrideGroupId !== undefined ? overrideGroupId : selectedGroupId || null;
    if (overrideGroupId !== undefined) {
      setSelectedGroupId(overrideGroupId || '');
    }

    let targetSessionId = activeSessionId;
    let startedAt = Date.now();
    let completed = false;
    let accContent = '';
    let accThinking = '';
    let accSteps: AiGuideStep[] = [];
    let pushedTempUser = false;

    try {
      if (!targetSessionId) {
        const created = await api.createAiSession({
          title: '新对话',
          boundGroupId: effectiveGroupId,
        });
        targetSessionId = created.session.id;
        setActiveSessionId(targetSessionId);
        setSessions(created.sessions);
      }

      setInput('');
      setPendingImage(null);
      setShowMemoryPanel(false);
      setStreamThinkingExpanded(true);
      stickToBottomRef.current = true;
      setShowScrollBottom(false);

      const controller = new AbortController();
      abortRef.current = controller;

      startedAt = Date.now();
      const tempUserId = `temp_u_${startedAt}`;
      pushedTempUser = true;
      setMessages((prev) => [
        ...prev,
        {
          id: tempUserId,
          sessionId: targetSessionId!,
          role: 'user',
          content: displayQuestion,
          imageUrl: imageToSend,
          thinking: '',
          steps: [],
          durationMs: null,
          suggestedKeywords: [],
          source: 'local',
          modelName: null,
          createdAt: new Date().toISOString(),
        },
      ]);
      stickToBottomRef.current = false;
      userToggledStreamThinkingRef.current = false;
      setStreamThinkingExpanded(true);
      setStreamDraft({
        steps: [],
        thinking: '',
        content: '',
        startedAt,
        elapsedMs: 0,
      });
      setPendingAnchorScroll((n) => n + 1);

      await api.streamBuyingGuide(
        clean,
        effectiveGroupId,
        (ev) => {
          if (ev.type === 'user_msg') {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempUserId ? ev.message : m))
            );
          } else if (ev.type === 'step') {
            const nextSteps = [...accSteps];
            const idx = nextSteps.findIndex((s) => s.id === ev.step.id);
            if (idx >= 0) nextSteps[idx] = ev.step;
            else nextSteps.push(ev.step);
            accSteps = nextSteps;
            setStreamDraft((prev) =>
              prev ? { ...prev, steps: nextSteps } : prev
            );
          } else if (ev.type === 'thinking_delta') {
            accThinking += ev.delta;
            setStreamDraft((prev) =>
              prev ? { ...prev, thinking: prev.thinking + ev.delta } : prev
            );
          } else if (ev.type === 'content_delta') {
            const isFirstContent = accContent.length === 0 && ev.delta.length > 0;
            accContent += ev.delta;
            if (isFirstContent && !userToggledStreamThinkingRef.current) {
              setStreamThinkingExpanded(false);
            }
            setStreamDraft((prev) =>
              prev ? { ...prev, content: prev.content + ev.delta } : prev
            );
          } else if (ev.type === 'done') {
            completed = true;
            setMessages(ev.messages);
            setStreamDraft(null);
            if (ev.session) {
              setActiveSessionId(ev.session.id);
            }
            void api.listAiSessions().then((r) => setSessions(r.sessions));
          } else if (ev.type === 'memories_saved') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === ev.messageId
                  ? {
                      ...m,
                      savedMemories: ev.memories.map((mem) => ({
                        id: mem.id,
                        category: mem.category,
                        content: mem.content,
                      })),
                    }
                  : m
              )
            );
            void api.listUserMemories().then((r) => setMemories(r.memories));
          } else if (ev.type === 'error') {
            setErrorTip(ev.error);
          }
        },
        controller.signal,
        imageToSend,
        targetSessionId,
        enableWebSearch,
        {
          enableWeatherContext,
          userCity: userCity.trim(),
        }
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorTip(err instanceof Error ? err.message : '流式分析失败，请重试');
      }
    } finally {
      abortRef.current = null;
      sendingRef.current = false;
      setSending(false);
      setStreamDraft(null);
      if (!completed && pushedTempUser && (accContent || accThinking)) {
        setMessages((prev) => [
          ...prev,
          {
            id: `aborted_${Date.now()}`,
            sessionId: targetSessionId ?? undefined,
            role: 'assistant',
            content: accContent || '（已停止生成）',
            thinking: accThinking,
            steps: accSteps.map((s) =>
              s.status === 'running' ? { ...s, status: 'done' } : s
            ),
            durationMs: Date.now() - startedAt,
            suggestedKeywords: [],
            source: 'local',
            modelName: '已手动停止',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    }
  };

  const groupNameMap = new Map(groups.map((g) => [g.id, g.name]));
  const activeGroups = groups.filter((g) => g.status !== 'archived');
  const archivedGroups = groups.filter((g) => g.status === 'archived');

  const handleSaveToExistingGroup = async (
    msgId: string,
    groupId: string,
    content: string
  ) => {
    if (!onSaveConclusionToGroup || !groupId || savingNoteMsgId) return;
    setSavingNoteMsgId(msgId);
    setErrorTip(null);
    try {
      await onSaveConclusionToGroup(groupId, buildNoteExcerpt(content));
      const gName = groupNameMap.get(groupId) || '商品组';
      setSavedMsgNotes((prev) => ({ ...prev, [msgId]: { groupId, groupName: gName } }));
      setNotePickerMsgId(null);
    } catch (err) {
      setErrorTip(err instanceof Error ? err.message : '存入商品组笔记失败，请重试');
    } finally {
      setSavingNoteMsgId(null);
    }
  };

  const handleCreateAndSaveGroup = async (
    msgId: string,
    groupName: string,
    content: string
  ) => {
    if (!onCreateGroupWithConclusion || savingNoteMsgId) return;
    const cleanName = groupName.trim();
    if (!cleanName) return;
    setSavingNoteMsgId(msgId);
    setErrorTip(null);
    try {
      const created = await onCreateGroupWithConclusion(cleanName, buildNoteExcerpt(content));
      setSavedMsgNotes((prev) => ({
        ...prev,
        [msgId]: { groupId: created.groupId, groupName: created.groupName },
      }));
      setNotePickerMsgId(null);
    } catch (err) {
      setErrorTip(err instanceof Error ? err.message : '新建商品组并存入笔记失败，请重试');
    } finally {
      setSavingNoteMsgId(null);
    }
  };

  return (
    <div
      className={isPage ? 'page-ai-shell' : 'drawer-overlay'}
      role={isPage ? 'region' : 'dialog'}
      aria-modal={isPage ? undefined : 'true'}
      aria-label="AI 选购助手"
    >
      <div className={`${isPage ? 'ai-page-frame' : 'drawer ai-drawer'} ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
        {sidebarOpen && (
          <aside className="ai-sidebar" aria-label="会话列表">
            <div className="ai-sidebar-head">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ width: '100%', justifyContent: 'center' }}
                disabled={sending}
                onClick={() => void handleCreateNewSession()}
              >
                <MessageSquarePlus size={14} />
                新建对话
              </button>
            </div>

            <div className="ai-session-list">
              {sessions.length === 0 ? (
                <div style={{ padding: '18px 12px', fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center' }}>
                  暂无历史会话，点击上方「新建对话」或直接提问即可开始。
                </div>
              ) : (
                sessions.map((sess) => {
                  const isActive = sess.id === activeSessionId;
                  const isEditingTitle = editingSessionId === sess.id;
                  const boundName = sess.boundGroupId ? groupNameMap.get(sess.boundGroupId) : null;
                  return (
                    <div
                      key={sess.id}
                      className={`ai-session-item ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        if (!isEditingTitle) void handleSwitchSession(sess);
                      }}
                    >
                      {isEditingTitle ? (
                        <input
                          autoFocus
                          className="ai-session-rename-input"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCommitRename(sess.id);
                            if (e.key === 'Escape') setEditingSessionId(null);
                          }}
                          onBlur={() => void handleCommitRename(sess.id)}
                        />
                      ) : (
                        <>
                          <div className="ai-session-title-row">
                            {sess.pinned && <Pin size={11} color="var(--accent-deal)" style={{ flexShrink: 0 }} />}
                            <span className="ai-session-title">{sess.title || '新对话'}</span>
                          </div>
                          <div className="ai-session-meta">
                            <span>{sess.messageCount} 条</span>
                            {boundName && (
                              <span className="ai-session-bound" title={boundName}>
                                {boundName}
                              </span>
                            )}
                          </div>
                        </>
                      )}

                      {!isEditingTitle && (
                        <div className="ai-session-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn-icon-xs"
                            title={sess.pinned ? '取消置顶' : '置顶会话'}
                            onClick={async () => {
                              const res = await api.updateAiSession(sess.id, { pinned: !sess.pinned });
                              setSessions(res.sessions);
                            }}
                          >
                            <Pin size={11} />
                          </button>
                          <button
                            type="button"
                            className="btn-icon-xs"
                            title="重命名"
                            onClick={() => {
                              setEditingSessionId(sess.id);
                              setEditingTitle(sess.title);
                            }}
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            type="button"
                            className="btn-icon-xs"
                            title="删除会话"
                            disabled={sending}
                            onClick={() => void handleDeleteSession(sess.id)}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}

        <div className="ai-main-pane">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? '收起历史会话栏' : '展开历史会话栏'}
              aria-label={sidebarOpen ? '收起历史会话栏' : '展开历史会话栏'}
              style={{ padding: '4px 6px' }}
            >
              {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
            </button>
            <Bot size={18} color="var(--accent-deal)" />
            <h3 className="modal-title">AI 选购助手</h3>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${showMemoryPanel ? 'btn-primary' : ''}`}
              onClick={() => setShowMemoryPanel((v) => !v)}
              title="管理跨会话长期购物偏好与会员记忆"
            >
              <BookmarkCheck size={13} />
              记忆偏好 ({enabledMemoryCount})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                if (!isPage) onClose?.();
                onOpenSettings();
              }}
              title="配置你的大模型 API Key"
            >
              <Settings size={13} />
              配置模型
            </button>
            {messages.length > 0 && !sending && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={async () => {
                  if (activeSessionId) {
                    const res = await api.clearAiSessionMessages(activeSessionId);
                    setSessions((prev) =>
                      prev.map((s) => (s.id === activeSessionId && res.session ? res.session : s))
                    );
                  } else {
                    await api.clearGuideMessages();
                  }
                  setMessages([]);
                  setExpandedMap({});
                  setNotePickerMsgId(null);
                }}
                title="清空当前会话消息"
              >
                <Trash2 size={14} />
              </button>
            )}
            {!isPage && onClose && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {showMemoryPanel && (
          <div className="ai-memory-panel">
            <div className="ai-memory-panel-head">
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>长期购物偏好记忆（跨会话生效）</div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  这里保存的会员身份、平台偏好与硬件门槛会自动带入所有新旧对话；单次买什么商品不会写入此处。
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setShowMemoryPanel(false)}
              >
                收起
              </button>
            </div>

            <form className="ai-memory-add-form" onSubmit={handleAddManualMemory}>
              <select
                value={newMemCategory}
                onChange={(e) => setNewMemCategory(e.target.value as UserMemoryCategory)}
                className="ai-group-select"
              >
                {(Object.keys(USER_MEMORY_CATEGORY_LABELS) as UserMemoryCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {USER_MEMORY_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
              <input
                value={newMemContent}
                onChange={(e) => setNewMemContent(e.target.value)}
                placeholder="手动添加一条偏好，如：我有淘宝88VIP / 只买京东自营 / 电脑至少32G"
                className="ai-memory-input"
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={!newMemContent.trim()}>
                <Plus size={13} />
                添加
              </button>
            </form>

            <div className="ai-memory-list">
              {memories.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '8px 0' }}>
                  暂无长期记忆。可在对话中说出“记住我有 88VIP / 只买京东自营”，或在上方手动添加。
                </div>
              ) : (
                memories.map((mem) => (
                  <div key={mem.id} className={`ai-memory-row ${mem.enabled ? '' : 'is-disabled'}`}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={mem.enabled}
                        onChange={async (e) => {
                          const res = await api.updateUserMemory(mem.id, { enabled: e.target.checked });
                          setMemories(res.memories);
                        }}
                      />
                      <span className="pill pill-neutral" style={{ fontSize: 11, flexShrink: 0 }}>
                        {USER_MEMORY_CATEGORY_LABELS[mem.category]}
                      </span>
                      <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {mem.content}
                      </span>
                    </label>
                    <span style={{ fontSize: 11, color: 'var(--ink-muted)', flexShrink: 0 }}>
                      {mem.source === 'auto' ? '自动提炼' : '手动'}
                    </span>
                    <button
                      type="button"
                      className="btn-icon-xs"
                      title="删除此条记忆"
                      onClick={async () => {
                        const res = await api.deleteUserMemory(mem.id);
                        setMemories(res.memories);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <div className="ai-drawer-scroll" ref={scrollBoxRef} onScroll={handleScroll}>
          {activeSession?.summary && (
            <div className="ai-summary-bar">
              <button
                type="button"
                className="ai-think-head"
                onClick={() => setSummaryExpanded((v) => !v)}
              >
                <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  已自动压缩早期对话前情摘要（长对话不断片 · 点击{summaryExpanded ? '收起' : '查看'}）
                </span>
                {summaryExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {summaryExpanded && (
                <div className="ai-think-body" style={{ marginBottom: 8 }}>
                  {activeSession.summary}
                </div>
              )}
            </div>
          )}

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border)',
              fontSize: 12.5,
              color: 'var(--ink-secondary)',
            }}
          >
            不知道买什么型号、或纠结配置差异时，告诉我<strong>用途、预算或纠结项</strong>。助手会自动结合你的关注商品、长期偏好记忆与全网好价爆料流式分析，推荐型号可一键去三平台搜同款。
          </div>

          {activeGroupName && messages.length === 0 && !streamDraft && (
            <button
              type="button"
              className="preset-chip active"
              style={{ alignSelf: 'flex-start' }}
              disabled={sending}
              onClick={() =>
                void sendQuestion(
                  `我正在看「${activeGroupName}」，这个品类有哪些核心配置坑点？同价位还有什么更值得买的替代款？`,
                  activeGroupId
                )
              }
            >
              <Sparkles size={12} style={{ marginRight: 4 }} />
              针对当前「{activeGroupName.slice(0, 18)}」给选配与替代建议
            </button>
          )}

          {messages.length === 0 && !streamDraft ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-muted)' }}>
                  试试直接这样问：
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontSize: 11.5, padding: '2px 8px', color: 'var(--accent-deal)' }}
                  onClick={() =>
                    setStarterPrompts((prev) => pickStarterPrompts(groups, prev))
                  }
                >
                  <RefreshCw size={11} />
                  换一批
                </button>
              </div>
              {starterPrompts.map((p, i) => (
                <button
                  key={`${i}_${p.slice(0, 12)}`}
                  type="button"
                  className="rec-card"
                  disabled={sending}
                  onClick={() => void sendQuestion(p)}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 500 }}>{p}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
              {(() => {
                let lastUserMsgIndex = -1;
                for (let i = messages.length - 1; i >= 0; i -= 1) {
                  if (messages[i]?.role === 'user') {
                    lastUserMsgIndex = i;
                    break;
                  }
                }
                return messages.map((m, idx) => {
                const prevUserMsg =
                  idx > 0 && messages[idx - 1]?.role === 'user' ? messages[idx - 1] : null;
                const noteTarget =
                  m.role === 'assistant'
                    ? resolveNoteTarget({
                        boundGroupId: selectedGroupId || null,
                        groups,
                        suggestedKeywords: m.suggestedKeywords,
                        userQuestion: prevUserMsg?.content ?? null,
                        assistantContent: m.content,
                        sessionTitle: activeSession?.title ?? null,
                      })
                    : null;
                const savedNote = savedMsgNotes[m.id];
                const isPickerOpen = notePickerMsgId === m.id && !savedNote;
                const isSavingThis = savingNoteMsgId === m.id;
                const keywordChips = Array.from(
                  new Set(
                    m.suggestedKeywords
                      .map((kw) => cleanKeywordForGroupName(kw))
                      .filter(Boolean)
                  )
                );

                return (
                <div
                  key={m.id}
                  ref={idx === lastUserMsgIndex ? latestUserMsgRef : undefined}
                  className="ai-msg-block"
                >
                  {m.role === 'user' ? (
                    <div className="ai-user-bubble">
                      {m.imageUrl && (
                        <img src={m.imageUrl} alt="上传的商品图片" className="ai-user-img" />
                      )}
                      <div>{m.content}</div>
                    </div>
                  ) : (
                    <div className="ai-assistant-turn">
                      <StepList steps={m.steps} />
                      <ThinkingBlock
                        thinking={m.thinking}
                        expanded={Boolean(expandedMap[m.id])}
                        durationMs={m.durationMs}
                        onToggle={() =>
                          setExpandedMap((prev) => ({
                            ...prev,
                            [m.id]: !prev[m.id],
                          }))
                        }
                      />
                      <RenderMarkdown text={m.content} />
                      <div className="ai-meta-footer">
                        {m.modelName && <span className="ai-model-tag">{m.modelName}</span>}
                        {m.suggestedKeywords.map((kw) => (
                          <button
                            key={kw}
                            type="button"
                            className="btn btn-sm"
                            style={{
                              borderColor: 'var(--accent-deal)',
                              color: 'var(--accent-deal)',
                              background: 'var(--accent-deal-soft)',
                            }}
                            onClick={() => {
                              if (!isPage) onClose?.();
                              onSearchKeyword(kw);
                            }}
                          >
                            <Search size={12} />
                            去三平台搜 · {kw}
                          </button>
                        ))}
                        {(onSaveConclusionToGroup || onCreateGroupWithConclusion) &&
                          noteTarget &&
                          (savedNote ? (
                            <div className="ai-note-saved-wrap">
                              <span className="ai-note-saved-tag">
                                <BookmarkCheck size={12} color="var(--accent-deal)" />
                                已存入「{formatShortGroupName(savedNote.groupName)}」笔记
                              </span>
                              {onSelectGroup && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  style={{ padding: '2px 8px', fontSize: 11.5, color: 'var(--accent-deal)' }}
                                  onClick={() => {
                                    if (!isPage) onClose?.();
                                    onSelectGroup(savedNote.groupId);
                                  }}
                                >
                                  查看关注商品
                                </button>
                              )}
                            </div>
                          ) : noteTarget.recommendedGroup && onSaveConclusionToGroup ? (
                            <div className="ai-note-split">
                              <button
                                type="button"
                                className="btn btn-sm ai-note-split-main"
                                disabled={isSavingThis}
                                onClick={() =>
                                  void handleSaveToExistingGroup(
                                    m.id,
                                    noteTarget.recommendedGroup!.id,
                                    m.content
                                  )
                                }
                                title={
                                  noteTarget.mode === 'bound'
                                    ? `保存到当前会话关联的「${noteTarget.recommendedGroup.name}」选购笔记中`
                                    : `智能匹配到「${noteTarget.recommendedGroup.name}」，点击存入笔记（可点右侧箭头切换或新建商品组）`
                                }
                              >
                                <BookmarkCheck size={12} />
                                {isSavingThis
                                  ? '存入中…'
                                  : `存入「${formatShortGroupName(noteTarget.recommendedGroup.name)}」笔记`}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm ai-note-split-toggle"
                                disabled={isSavingThis}
                                aria-expanded={isPickerOpen}
                                title="选择其他商品组或新建商品组"
                                onClick={() => {
                                  if (isPickerOpen) {
                                    setNotePickerMsgId(null);
                                  } else {
                                    setNotePickerMsgId(m.id);
                                    setNotePickerNewName(noteTarget.suggestedNewGroupName);
                                    setNotePickerGroupId(noteTarget.recommendedGroup!.id);
                                  }
                                }}
                              >
                                <ChevronDown size={12} />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={isSavingThis}
                              aria-expanded={isPickerOpen}
                              title="选择已有商品组或新建商品组保存此条结论"
                              onClick={() => {
                                if (isPickerOpen) {
                                  setNotePickerMsgId(null);
                                } else {
                                  setNotePickerMsgId(m.id);
                                  setNotePickerNewName(noteTarget.suggestedNewGroupName);
                                  setNotePickerGroupId('');
                                }
                              }}
                            >
                              <BookmarkCheck size={12} />
                              存入商品组笔记
                              <ChevronDown size={12} />
                            </button>
                          ))}
                      </div>
                      {isPickerOpen && noteTarget && (
                        <div className="ai-note-picker">
                          <div className="ai-note-picker-head">
                            <span>
                              {noteTarget.mode === 'unmatched'
                                ? '当前对话未匹配到已有商品组，可新建商品组保存，或手动选择已有商品组'
                                : '切换目标商品组或新建商品组保存'}
                            </span>
                            <button
                              type="button"
                              className="btn-icon-xs"
                              title="收起"
                              onClick={() => setNotePickerMsgId(null)}
                            >
                              <X size={12} />
                            </button>
                          </div>

                          {onCreateGroupWithConclusion && (
                            <div className="ai-note-picker-section">
                              <div className="ai-note-picker-label">新建商品组并存入</div>
                              <div className="ai-note-picker-row">
                                <input
                                  type="text"
                                  className="ai-note-picker-input"
                                  value={notePickerNewName}
                                  disabled={isSavingThis}
                                  placeholder="输入新商品组名称，例如：华为WATCH D 血压手表"
                                  onChange={(e) => setNotePickerNewName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleCreateAndSaveGroup(m.id, notePickerNewName, m.content);
                                    }
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={isSavingThis || !notePickerNewName.trim()}
                                  onClick={() =>
                                    void handleCreateAndSaveGroup(m.id, notePickerNewName, m.content)
                                  }
                                >
                                  <Plus size={12} />
                                  {isSavingThis ? '创建中…' : '新建并存入'}
                                </button>
                              </div>
                              {keywordChips.length > 1 && (
                                <div className="ai-note-picker-chips">
                                  {keywordChips.map((chip) => (
                                    <button
                                      key={chip}
                                      type="button"
                                      className={`ai-note-picker-chip ${
                                        notePickerNewName.trim() === chip ? 'active' : ''
                                      }`}
                                      onClick={() => setNotePickerNewName(chip)}
                                    >
                                      {chip}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {onSaveConclusionToGroup && groups.length > 0 && (
                            <div className="ai-note-picker-section">
                              <div className="ai-note-picker-label">或存入已有商品组</div>
                              <div className="ai-note-picker-row">
                                <select
                                  className="ai-group-select"
                                  style={{ flex: 1, maxWidth: 'none' }}
                                  value={notePickerGroupId}
                                  disabled={isSavingThis}
                                  onChange={(e) => setNotePickerGroupId(e.target.value)}
                                >
                                  <option value="">请选择已有商品组…</option>
                                  {activeGroups.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}
                                    </option>
                                  ))}
                                  {archivedGroups.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}（已归档）
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={isSavingThis || !notePickerGroupId}
                                  onClick={() =>
                                    void handleSaveToExistingGroup(m.id, notePickerGroupId, m.content)
                                  }
                                >
                                  {isSavingThis ? '存入中…' : '存入所选'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      {m.webSources && m.webSources.length > 0 && (
                        <div className="ai-sources-box">
                          <button
                            type="button"
                            className="ai-think-head"
                            onClick={() =>
                              setSourcesExpandedMap((prev) => ({
                                ...prev,
                                [m.id]: !prev[m.id],
                              }))
                            }
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                              <Globe size={12} color="var(--accent-deal)" />
                              参考实时网页来源 ({m.webSources.length})
                            </span>
                            {sourcesExpandedMap[m.id] ? (
                              <ChevronDown size={14} />
                            ) : (
                              <ChevronRight size={14} />
                            )}
                          </button>
                          {sourcesExpandedMap[m.id] && (
                            <div className="ai-sources-list">
                              {m.webSources.map((src, sIdx) => (
                                <a
                                  key={`${src.url}_${sIdx}`}
                                  href={src.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="ai-source-link"
                                >
                                  <div className="ai-source-title">
                                    <span>{src.title}</span>
                                    <ExternalLink size={11} style={{ flexShrink: 0 }} />
                                  </div>
                                  {(src.siteName || src.publishedAt) && (
                                    <div className="ai-source-meta">
                                      {[src.siteName, src.publishedAt].filter(Boolean).join(' · ')}
                                    </div>
                                  )}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {m.savedMemories && m.savedMemories.length > 0 && (
                        <div className="ai-memory-toast">
                          <span style={{ fontWeight: 600, color: 'var(--accent-deal)' }}>
                            <BookmarkCheck size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                            已记住偏好：
                          </span>
                          {m.savedMemories.map((sm) => (
                            <span key={sm.id} className="ai-memory-saved-chip">
                              <span>{sm.content}</span>
                              <button
                                type="button"
                                className="ai-memory-revoke-btn"
                                title="撤销并删除此条偏好记忆"
                                onClick={() => void handleRevokeSavedMemory(m.id, sm.id)}
                              >
                                <Undo2 size={10} />
                                撤销
                              </button>
                            </span>
                          ))}
                          <button
                            type="button"
                            className="ai-memory-manage-link"
                            onClick={() => setShowMemoryPanel(true)}
                          >
                            管理
                          </button>
                        </div>
                      )}
                      {idx === messages.length - 1 &&
                        !sending &&
                        m.followUpQuestions &&
                        m.followUpQuestions.length > 0 && (
                          <div className="ai-followups">
                            <div className="ai-followups-label">你可能还想问</div>
                            <div className="ai-followups-list">
                              {m.followUpQuestions.map((q) => (
                                <button
                                  key={q}
                                  type="button"
                                  className="ai-followup-chip"
                                  onClick={() => void sendQuestion(q)}
                                >
                                  <CornerDownRight size={12} color="var(--accent-deal)" />
                                  <span>{q}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                    </div>
                  )}
                </div>
                );
                });
              })()}

              {streamDraft && (
                <div className="ai-assistant-turn">
                  <StepList steps={streamDraft.steps} />
                  <ThinkingBlock
                    thinking={streamDraft.thinking}
                    expanded={streamThinkingExpanded}
                    streaming={!streamDraft.content}
                    durationMs={streamDraft.elapsedMs}
                    onToggle={() => {
                      userToggledStreamThinkingRef.current = true;
                      setStreamThinkingExpanded((v) => !v);
                    }}
                  />
                  {streamDraft.content && (
                    <RenderMarkdown text={streamDraft.content} streaming={sending} />
                  )}
                </div>
              )}
            </>
          )}

          {errorTip && (
            <div style={{ fontSize: 12.5, color: 'var(--accent-alert)' }}>{errorTip}</div>
          )}

          {showScrollBottom && (
            <button
              type="button"
              className="ai-scroll-bottom-btn"
              onClick={scrollToBottom}
              title="回到底部"
              aria-label="回到底部"
            >
              <ArrowDown size={15} />
            </button>
          )}
          {streamDraft && <div className="ai-turn-spacer" aria-hidden="true" />}
          <div ref={bottomRef} />
        </div>

        <form
          className="ai-composer-wrap"
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(input);
          }}
        >
          <div className="ai-composer">
            {pendingImage && (
              <div className="ai-image-preview">
                <img src={pendingImage} alt="待发送商品图片" className="ai-image-thumb" />
                <span style={{ fontSize: 12, color: 'var(--ink-secondary)', flex: 1 }}>
                  已附带商品图片，可补充提问或直接发送识图分析
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setPendingImage(null)}
                  title="移除图片"
                  aria-label="移除图片"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                const imgItem = items.find((it) => it.type.startsWith('image/'));
                if (imgItem) {
                  const f = imgItem.getAsFile();
                  if (f) {
                    e.preventDefault();
                    void handlePickedImageFile(f);
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendQuestion(input);
                }
              }}
              placeholder="说说你想买什么、预算多少、纠结哪个配置，或直接 Ctrl+V 粘贴商品截图（Enter 发送）"
            />
            <div className="ai-composer-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                <select
                  className="ai-group-select"
                  value={selectedGroupId}
                  disabled={sending}
                  aria-label="选择关联商品组"
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setSelectedGroupId(nextVal);
                    if (activeSessionId) {
                      void api
                        .updateAiSession(activeSessionId, {
                          boundGroupId: nextVal || null,
                        })
                        .then((r) => setSessions(r.sessions));
                    }
                  }}
                >
                  <option value="">不关联商品组（自由提问）</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      关联：{g.name.slice(0, 18)}
                      {g.lowestNetPrice !== null ? ` (${formatYuan(g.lowestNetPrice)})` : ''}
                    </option>
                  ))}
                </select>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handlePickedImageFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={sending}
                  onClick={() => fileInputRef.current?.click()}
                  title="上传商品主图、参数表或购物车截图（也支持直接 Ctrl+V 粘贴）"
                >
                  <ImagePlus size={13} />
                  传图片
                </button>
                <button
                  type="button"
                  className={`ai-web-toggle ${enableWebSearch ? 'active' : ''}`}
                  disabled={sending}
                  onClick={() => setEnableWebSearch((v) => !v)}
                  title={
                    enableWebSearch
                      ? '已开启实时联网搜索（回答前先查最新机型与发布动态）'
                      : '已关闭实时联网搜索（仅结合关注商品与记忆回答）'
                  }
                >
                  <Globe size={12} />
                  {enableWebSearch ? '联网搜索：开' : '联网搜索：关'}
                </button>

                <div className="ai-weather-wrap" ref={weatherWrapRef}>
                  <button
                    type="button"
                    className={`ai-web-toggle ${enableWeatherContext && userCity ? 'active' : ''}`}
                    disabled={sending}
                    onClick={() => setWeatherPopoverOpen((v) => !v)}
                    title={
                      enableWeatherContext
                        ? weather
                          ? `当前感知：${weather.city} ${weather.condition} ${weather.temperature}°C（点击切换城市或开关）`
                          : userCity
                            ? `常驻城市：${userCity}（点击查看天气或修改）`
                            : '点击设置常驻城市，供 AI 结合天气与各地国补政策给建议'
                        : '已关闭位置与天气感知（点击重新开启）'
                    }
                  >
                    <MapPin size={12} />
                    <span>
                      {!enableWeatherContext
                        ? '位置：关'
                        : weather
                          ? `${weather.city} · ${Math.round(weather.temperature)}°C ${weather.condition}`
                          : userCity
                            ? weatherLoading
                              ? `${userCity} · 获取天气中`
                              : userCity
                            : '设置城市'}
                    </span>
                  </button>

                  {weatherPopoverOpen && (
                    <div className="ai-weather-popover" role="dialog" aria-label="城市与天气设置">
                      <div className="ai-weather-pop-head">
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={enableWeatherContext}
                            onChange={(e) => void handleToggleWeatherEnabled(e.target.checked)}
                          />
                          <span>结合位置与天气提供建议</span>
                        </label>
                        {userCity && enableWeatherContext && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{ padding: '2px 6px', fontSize: 11.5 }}
                            disabled={weatherLoading}
                            onClick={() => void loadWeatherForCity(userCity, true)}
                            title="刷新实时天气"
                          >
                            <RefreshCw size={11} className={weatherLoading ? 'spin' : undefined} />
                            刷新
                          </button>
                        )}
                      </div>

                      <div className="ai-weather-city-row">
                        <input
                          value={cityDraft}
                          onChange={(e) => setCityDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void applyWeatherCity(cityDraft, true);
                            }
                          }}
                          placeholder="输入城市名，如 杭州"
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void applyWeatherCity(cityDraft, true)}
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={detectingCity}
                          onClick={() => void handleDetectWeatherCity()}
                        >
                          <LocateFixed size={12} />
                          {detectingCity ? '识别中' : '自动识别'}
                        </button>
                      </div>

                      <div className="ai-weather-quick-cities">
                        {['北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '南京'].map(
                          (cityName) => (
                            <button
                              key={cityName}
                              type="button"
                              className={`ai-weather-city-chip ${userCity === cityName ? 'active' : ''}`}
                              onClick={() => void applyWeatherCity(cityName, true)}
                            >
                              {cityName}
                            </button>
                          )
                        )}
                        {userCity && (
                          <button
                            type="button"
                            className="ai-weather-city-chip"
                            onClick={() => void applyWeatherCity('', false)}
                          >
                            清空
                          </button>
                        )}
                      </div>

                      {locationHint && (
                        <div className={`ai-weather-hint ${locationHint.warn ? 'is-warn' : ''}`}>
                          {locationHint.text}
                        </div>
                      )}

                      {enableWeatherContext && weather && (
                        <div className="ai-weather-forecast">
                          <div className="ai-weather-now">
                            <CloudSun size={14} color="var(--accent-deal)" />
                            <strong>{weather.city}</strong>
                            <span>
                              {weather.condition} {weather.temperature}°C（体感 {weather.apparentTemperature}°C
                              {weather.humidity !== null ? ` · 湿度 ${weather.humidity}%` : ''}）
                            </span>
                          </div>
                          {weather.forecast.length > 0 && (
                            <div className="ai-weather-days">
                              {weather.forecast.slice(0, 3).map((d) => (
                                <div key={d.date} className="ai-weather-day">
                                  <span className="num">{d.date.slice(5)}</span>
                                  <span>{d.condition}</span>
                                  <span className="num">
                                    {d.tempMin}~{d.tempMax}°C
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {sending ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{
                    borderColor: 'var(--accent-alert)',
                    color: 'var(--accent-alert)',
                    background: 'var(--accent-alert-soft)',
                  }}
                  onClick={stopStreaming}
                >
                  <Square size={12} fill="currentColor" />
                  停止生成
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={!input.trim() && !pendingImage}
                >
                  <Send size={13} />
                  发送
                </button>
              )}
            </div>
          </div>
        </form>
        </div>
      </div>
    </div>
  );
}
