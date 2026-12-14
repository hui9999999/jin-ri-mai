import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ThemeAccent = 'emerald' | 'warm' | 'ocean' | 'slate' | 'violet';

export interface ThemeConfig {
  mode: ThemeMode;
  accent: ThemeAccent;
}

export const THEME_STORAGE_KEY = 'pl_theme_v1';
const THEME_EVENT = 'pl-theme-change';

const DEFAULT_THEME: ThemeConfig = {
  mode: 'light',
  accent: 'emerald',
};

export interface ThemeAccentMeta {
  id: ThemeAccent;
  label: string;
  desc: string;
  lightSwatch: { canvas: string; surface: string; accent: string };
  darkSwatch: { canvas: string; surface: string; accent: string };
}

export const THEME_ACCENTS: ThemeAccentMeta[] = [
  {
    id: 'emerald',
    label: '青翠',
    desc: '薄荷翠绿，清爽理性',
    lightSwatch: { canvas: '#F6F8F7', surface: '#FFFFFF', accent: '#0D7A5F' },
    darkSwatch: { canvas: '#101513', surface: '#171E1B', accent: '#2BB68E' },
  },
  {
    id: 'warm',
    label: '暖纸',
    desc: '米杏纸感，温和护眼',
    lightSwatch: { canvas: '#FAF7F2', surface: '#FFFDF9', accent: '#B85A18' },
    darkSwatch: { canvas: '#171412', surface: '#201B18', accent: '#E0893D' },
  },
  {
    id: 'ocean',
    label: '晴蓝',
    desc: '冷净灰蓝，效率工具感',
    lightSwatch: { canvas: '#F4F7FB', surface: '#FFFFFF', accent: '#2563EB' },
    darkSwatch: { canvas: '#0F1520', surface: '#161F2E', accent: '#4E8DF5' },
  },
  {
    id: 'slate',
    label: '石墨',
    desc: '极简中性灰，聚焦主图',
    lightSwatch: { canvas: '#F5F5F6', surface: '#FFFFFF', accent: '#27272A' },
    darkSwatch: { canvas: '#111113', surface: '#19191C', accent: '#E4E4E7' },
  },
  {
    id: 'violet',
    label: '暮紫',
    desc: '柔和灰紫，现代轻量感',
    lightSwatch: { canvas: '#F7F6FA', surface: '#FFFFFF', accent: '#6D28D9' },
    darkSwatch: { canvas: '#14121B', surface: '#1C1926', accent: '#9D74F7' },
  },
];

const VALID_MODES = new Set<ThemeMode>(['light', 'dark', 'system']);
const VALID_ACCENTS = new Set<ThemeAccent>(['emerald', 'warm', 'ocean', 'slate', 'violet']);

export function loadThemeConfig(): ThemeConfig {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_THEME;
    const parsed = JSON.parse(raw) as Partial<ThemeConfig>;
    return {
      mode: parsed.mode && VALID_MODES.has(parsed.mode) ? parsed.mode : DEFAULT_THEME.mode,
      accent:
        parsed.accent && VALID_ACCENTS.has(parsed.accent)
          ? parsed.accent
          : DEFAULT_THEME.accent,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

export function resolveEffectiveMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

const TITLEBAR_SYMBOL_COLORS: Record<'light' | 'dark', Record<ThemeAccent, string>> = {
  light: {
    emerald: '#14221C',
    warm: '#261D15',
    ocean: '#141E2E',
    slate: '#18181B',
    violet: '#1B1628',
  },
  dark: {
    emerald: '#E8F0EC',
    warm: '#F3ECE4',
    ocean: '#E7EEF8',
    slate: '#F2F2F5',
    violet: '#EFEBF8',
  },
};

export function applyThemeConfig(config: ThemeConfig, persist = true): 'light' | 'dark' {
  const effective = resolveEffectiveMode(config.mode);
  const bridge =
    typeof window !== 'undefined'
      ? (
          window as unknown as {
            plDesktop?: {
              isDesktop?: boolean;
              setTitleBarTheme?: (p: { color: string; symbolColor: string }) => Promise<unknown>;
            };
          }
        ).plDesktop
      : undefined;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = effective;
    root.dataset.accent = config.accent;
    root.style.colorScheme = effective;
    if (bridge?.isDesktop) {
      root.dataset.desktop = '1';
    }
  }
  if (bridge?.setTitleBarTheme) {
    const symbolColor = TITLEBAR_SYMBOL_COLORS[effective][config.accent];
    void bridge.setTitleBarTheme({ color: '#00000000', symbolColor }).catch(() => {});
  }
  if (persist && typeof window !== 'undefined') {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent<ThemeConfig>(THEME_EVENT, { detail: config }));
  }
  return effective;
}

let systemListenerBound = false;

export function initTheme(): void {
  const initial = loadThemeConfig();
  applyThemeConfig(initial, false);

  if (systemListenerBound || typeof window === 'undefined' || !window.matchMedia) return;
  systemListenerBound = true;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const onSystemChange = () => {
    const current = loadThemeConfig();
    if (current.mode === 'system') {
      applyThemeConfig(current, false);
      window.dispatchEvent(new CustomEvent<ThemeConfig>(THEME_EVENT, { detail: current }));
    }
  };
  media.addEventListener('change', onSystemChange);
}

export function useTheme() {
  const [config, setConfig] = useState<ThemeConfig>(() => loadThemeConfig());
  const [effectiveMode, setEffectiveMode] = useState<'light' | 'dark'>(() =>
    resolveEffectiveMode(loadThemeConfig().mode)
  );

  useEffect(() => {
    const sync = (next?: ThemeConfig) => {
      const target = next ?? loadThemeConfig();
      setConfig(target);
      setEffectiveMode(resolveEffectiveMode(target.mode));
    };

    const onThemeEvent = (e: Event) => {
      const detail = (e as CustomEvent<ThemeConfig>).detail;
      sync(detail);
    };

    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onMediaChange = () => sync();

    window.addEventListener(THEME_EVENT, onThemeEvent);
    media?.addEventListener('change', onMediaChange);
    return () => {
      window.removeEventListener(THEME_EVENT, onThemeEvent);
      media?.removeEventListener('change', onMediaChange);
    };
  }, []);

  const setMode = useCallback((mode: ThemeMode) => {
    const latest = loadThemeConfig();
    const next: ThemeConfig = { ...latest, mode };
    const eff = applyThemeConfig(next, true);
    setConfig(next);
    setEffectiveMode(eff);
  }, []);

  const setAccent = useCallback((accent: ThemeAccent) => {
    const latest = loadThemeConfig();
    const next: ThemeConfig = { ...latest, accent };
    const eff = applyThemeConfig(next, true);
    setConfig(next);
    setEffectiveMode(eff);
  }, []);

  const toggleQuickDark = useCallback(() => {
    const latest = loadThemeConfig();
    const curEff = resolveEffectiveMode(latest.mode);
    const nextMode: ThemeMode = curEff === 'dark' ? 'light' : 'dark';
    const next: ThemeConfig = { ...latest, mode: nextMode };
    const eff = applyThemeConfig(next, true);
    setConfig(next);
    setEffectiveMode(eff);
  }, []);

  return { config, effectiveMode, setMode, setAccent, toggleQuickDark };
}
