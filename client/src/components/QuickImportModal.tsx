import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Info,
  Link2,
  Loader2,
  LogIn,
  PenLine,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { calculateNetPrice } from '@shared/pricing';
import {
  PLATFORM_LABELS,
  type GroupSummary,
  type OfferSkuGroup,
  type OfferSkuOption,
  type Platform,
  type PlatformOffer,
} from '@shared/types';
import { api } from '../api';
import {
  fetchDetailViaDesktop,
  isDesktopApp,
  openPlatformLogin,
} from '../desktopBridge';
import { PlatformBadge, formatYuan } from './PlatformBadge';
import { ProductThumb } from './ProductThumb';

export interface ImportPrefill {
  rawText?: string;
  targetGroupId?: string | null;
  platform?: Platform;
  title?: string;
  url?: string;
  shopName?: string;
  skuLabel?: string;
  price?: number | null;
  coupon?: number | null;
  specQty?: number | null;
  specUnit?: string | null;
  imageUrl?: string;
  source?: 'manual' | 'desktop' | 'extension' | 'screenshot' | 'smzdm' | 'url';
}

interface QuickImportModalProps {
  open: boolean;
  groups: GroupSummary[];
  prefill: ImportPrefill | null;
  onClose: () => void;
  onImported: (groupId: string, createdOffer?: PlatformOffer) => Promise<void>;
}

type EntryTab = 'link' | 'screenshot' | 'manual';
type HintTone = 'info' | 'success' | 'warn' | 'error';

const SHARE_TRIGGER_RE =
  /https?:\/\/|jd\.com|taobao\.com|tmall\.com|yangkeduo\.com|pinduoduo\.com|[￥¥€₴₤₵]\s*[A-Za-z0-9]{6,}|口令/i;

export function QuickImportModal({
  open,
  groups,
  prefill,
  onClose,
  onImported,
}: QuickImportModalProps) {
  const [entryTab, setEntryTab] = useState<EntryTab>('link');
  const [rawText, setRawText] = useState('');
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [groupId, setGroupId] = useState('');
  const [groupName, setGroupName] = useState('');
  const [targetPrice, setTargetPrice] = useState('');

  const [platform, setPlatform] = useState<Platform>('jd');
  const [shopName, setShopName] = useState('');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [skuLabel, setSkuLabel] = useState('');
  const [skuGroups, setSkuGroups] = useState<OfferSkuGroup[]>([]);
  const [skuOptions, setSkuOptions] = useState<OfferSkuOption[]>([]);
  const [specQty, setSpecQty] = useState('1');
  const [specUnit, setSpecUnit] = useState('件');
  const [listPrice, setListPrice] = useState('');
  const [fullReduction, setFullReduction] = useState('0');
  const [coupon, setCoupon] = useState('0');
  const [subsidy, setSubsidy] = useState('0');
  const [isOfficial, setIsOfficial] = useState(false);

  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [screenshotPreview, setScreenshotPreview] = useState('');
  const [draggingImg, setDraggingImg] = useState(false);

  const [parsing, setParsing] = useState(false);
  const [recognizingImg, setRecognizingImg] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [hint, setHint] = useState('');
  const [hintTone, setHintTone] = useState<HintTone>('info');
  const [loginNeededPlatform, setLoginNeededPlatform] = useState<
    'jd' | 'taobao' | 'pdd' | null
  >(null);
  const [sourceTag, setSourceTag] = useState<ImportPrefill['source']>('manual');
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const groupNameRef = useRef(groupName);
  groupNameRef.current = groupName;

  const runParse = useCallback(
    async (textToParse: string, replaceGroupName = false) => {
      const clean = textToParse.trim();
      if (!clean) return;
      setParsing(true);
      setHint('');
      setHintTone('info');
      setLoginNeededPlatform(null);
      const desktop = isDesktopApp();

      try {
        const { parsed, metadata } = await api.parseShareInput(clean, !desktop);
        let nextPlatform = parsed.platform;
        let nextTitle = parsed.title || '';
        let nextShop = parsed.shopName || '';
        let nextPrice = parsed.price;
        let nextImage = metadata?.imageUrl || '';
        let nextSkuLabel = '';

        setPlatform(nextPlatform);
        if (parsed.url) setUrl(parsed.url);
        if (nextTitle) {
          setTitle(nextTitle);
          setGroupName((prev) => (replaceGroupName || !prev ? nextTitle : prev));
        }
        if (nextShop) {
          setShopName(nextShop);
          if (/自营|官方|旗舰/.test(nextShop)) setIsOfficial(true);
        }
        if (nextPrice !== null) setListPrice(String(nextPrice));
        if (parsed.couponHint !== null && parsed.couponHint > 0) {
          setCoupon(String(parsed.couponHint));
          setDetailsExpanded(true);
        }
        if (parsed.specQty !== null) {
          setSpecQty(String(parsed.specQty));
          if (parsed.specQty !== 1) setDetailsExpanded(true);
        }
        if (parsed.specUnit) {
          setSpecUnit(parsed.specUnit);
          if (parsed.specUnit !== '件') setDetailsExpanded(true);
        }
        if (nextImage) setImageUrl(nextImage);

        const canDesktopFetch =
          desktop &&
          Boolean(parsed.url) &&
          (parsed.platform === 'jd' ||
            parsed.platform === 'taobao' ||
            parsed.platform === 'tmall' ||
            parsed.platform === 'pdd');

        if (canDesktopFetch && parsed.url) {
          setHint('已识别链接，正在复用本机登录态抓取实时标价与详情…');
          setHintTone('info');
          const detailRes = await fetchDetailViaDesktop(parsed.url);
          if (detailRes.ok) {
            if (detailRes.platform) {
              nextPlatform = detailRes.platform;
              setPlatform(nextPlatform);
            }
            if (detailRes.title) {
              nextTitle = detailRes.title;
              setTitle(nextTitle);
              setGroupName((prev) => (replaceGroupName || !prev ? nextTitle : prev));
            }
            if (detailRes.shopName) {
              nextShop = detailRes.shopName;
              setShopName(nextShop);
              if (/自营|官方|旗舰/.test(nextShop)) setIsOfficial(true);
            }
            if (detailRes.price !== undefined && detailRes.price !== null && detailRes.price > 0) {
              nextPrice = detailRes.price;
              setListPrice(String(detailRes.price));
            }
            if (detailRes.skuLabel) {
              nextSkuLabel = detailRes.skuLabel;
              setSkuLabel(nextSkuLabel);
              setDetailsExpanded(true);
            }
            if (detailRes.imageUrl) {
              nextImage = detailRes.imageUrl;
              setImageUrl(nextImage);
            }
            if (detailRes.skuGroups && detailRes.skuGroups.length > 0) {
              setSkuGroups(detailRes.skuGroups);
            }
            if (detailRes.skuOptions && detailRes.skuOptions.length > 0) {
              setSkuOptions(detailRes.skuOptions);
            }
            setSourceTag('desktop');
            setHintTone('success');
            setHint(
              nextPrice !== null && nextPrice > 0
                ? `已通过本机登录态抓取实时详情（标价 ${formatYuan(nextPrice)}），请核对后保存。`
                : '已抓取商品详情信息，请核对或补填标价后保存。'
            );
          } else if (detailRes.needsLogin) {
            const pKey = (parsed.platform === 'tmall' ? 'taobao' : parsed.platform) as
              | 'jd'
              | 'taobao'
              | 'pdd';
            setLoginNeededPlatform(pKey);
            setHintTone('warn');
            setHint(
              `${PLATFORM_LABELS[pKey]}需要登录后才能抓取实时详情价，可点击右侧「去登录并重抓」或先手动核对标价。`
            );
          } else if (detailRes.priceMasked) {
            setHintTone('warn');
            setHint(
              '拼多多详情页价被隐藏，已保留基础识别字段；请核对实际价格，或从「三平台搜同款」选择该商品。'
            );
          } else {
            setHintTone('warn');
            setHint(
              detailRes.error ||
                '桌面端详情抓取未完整返回，已保留基础解析信息，请核对标价后保存。'
            );
          }
          return;
        }

        if (metadata && !metadata.ok && metadata.error) {
          setHintTone('warn');
          setHint(metadata.error);
        } else if (metadata?.ok) {
          setSourceTag('url');
          setHintTone('success');
          setHint('已识别商品链接与基础信息，请核对标价及可用优惠券后保存（同链接会自动去重更新）。');
        } else {
          setHintTone('success');
          setHint('已从粘贴文本提取商品信息，请核对后保存。');
        }
      } catch (err) {
        setHintTone('error');
        setHint(err instanceof Error ? err.message : '解析失败，请手动填写');
      } finally {
        setParsing(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    setHint('');
    setHintTone('info');
    setLoginNeededPlatform(null);
    setScreenshotPreview('');
    setDraggingImg(false);

    const p = prefill ?? {};
    const curGroups = groupsRef.current;
    setSourceTag(p.source ?? 'manual');
    setRawText(p.rawText ?? '');
    if (p.targetGroupId) {
      setMode('existing');
      setGroupId(p.targetGroupId);
    } else {
      setMode('new');
      setGroupId(curGroups[0]?.id ?? '');
    }

    if (p.source === 'screenshot') setEntryTab('screenshot');
    else if (p.title && !p.rawText) setEntryTab('manual');
    else setEntryTab('link');

    setPlatform(p.platform ?? 'jd');
    setTitle(p.title ?? '');
    setGroupName(p.title ?? '');
    setTargetPrice('');
    setUrl(p.url ?? '');
    setImageUrl(p.imageUrl ?? '');
    setSkuLabel(p.skuLabel ?? '');
    setSkuGroups([]);
    setSkuOptions([]);
    setSpecQty(p.specQty ? String(p.specQty) : '1');
    setSpecUnit(p.specUnit ?? '件');
    setListPrice(p.price !== undefined && p.price !== null ? String(p.price) : '');
    setFullReduction('0');
    setCoupon(p.coupon ? String(p.coupon) : '0');
    setSubsidy('0');
    setIsOfficial(Boolean(p.shopName && /自营|官方|旗舰/.test(p.shopName)));
    setShopName(p.shopName ?? '');

    const hasAdvancedPrefill = Boolean(
      (p.coupon && p.coupon > 0) ||
        (p.specQty && p.specQty !== 1) ||
        (p.specUnit && p.specUnit !== '件') ||
        p.skuLabel
    );
    setDetailsExpanded(hasAdvancedPrefill);

    if (p.rawText && !p.title) {
      void runParse(p.rawText, true);
    }
  }, [open, prefill, runParse]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, submitting]);

  const handleImageFile = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      setHintTone('warn');
      setHint('请选择图片格式文件（PNG / JPG / WEBP）进行识价。');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setEntryTab('screenshot');
      setScreenshotPreview(dataUrl);
      setRecognizingImg(true);
      setLoginNeededPlatform(null);
      setHintTone('info');
      setHint('正在调用视觉大模型识别购物车 / 结算截图价格…');
      try {
        const res = await api.parseScreenshot(dataUrl);
        if (res.ok && res.parsed) {
          const d = res.parsed;
          setPlatform(d.platform);
          setTitle(d.title);
          if (!groupNameRef.current) setGroupName(d.title);
          if (d.shopName) {
            setShopName(d.shopName);
            if (/自营|官方|旗舰/.test(d.shopName)) setIsOfficial(true);
          }
          if (d.skuLabel) setSkuLabel(d.skuLabel);
          if (d.listPrice !== null) setListPrice(String(d.listPrice));
          else if (d.netPrice !== null) setListPrice(String(d.netPrice));
          setFullReduction(String(d.fullReduction || 0));
          setCoupon(String(d.coupon || 0));
          setSubsidy(String(d.subsidy || 0));
          if (d.specQty) setSpecQty(String(d.specQty));
          if (d.specUnit) setSpecUnit(d.specUnit);
          if (
            (d.fullReduction && d.fullReduction > 0) ||
            (d.coupon && d.coupon > 0) ||
            (d.subsidy && d.subsidy > 0) ||
            Boolean(d.skuLabel) ||
            (d.specQty && d.specQty !== 1) ||
            (d.specUnit && d.specUnit !== '件')
          ) {
            setDetailsExpanded(true);
          }
          setSourceTag('screenshot');
          setHintTone('success');
          setHint(
            `截图识别完成${d.netPrice ? `（预估实付 ${formatYuan(d.netPrice)}）` : ''}，请核对各项字段后保存。`
          );
        } else {
          setHintTone('error');
          setHint(res.error || '截图识价未返回结果，请检查视觉模型配置或手动填写。');
        }
      } catch (err) {
        setHintTone('error');
        setHint(err instanceof Error ? err.message : '截图识别失败');
      } finally {
        setRecognizingImg(false);
      }
    };
    reader.readAsDataURL(file);
  }, []);

  const handleGlobalPaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleImageFile(file);
          return;
        }
      }
    }
  };

  const handleLoginAndRetryParse = async () => {
    if (!loginNeededPlatform || loggingIn) return;
    setLoggingIn(true);
    try {
      const loginRes = await openPlatformLogin(loginNeededPlatform);
      if (loginRes.loggedIn || loginRes.ok) {
        await runParse(rawText || url);
      } else {
        setHintTone('warn');
        setHint(loginRes.error || '未完成登录，请确认登录成功后重试。');
      }
    } finally {
      setLoggingIn(false);
    }
  };

  const previewBreakdown = useMemo(() => {
    const parsedList = Number(listPrice);
    if (!listPrice.trim() || !Number.isFinite(parsedList) || parsedList <= 0) return null;
    return calculateNetPrice({
      listPrice: parsedList,
      fullReduction: Number(fullReduction) || 0,
      coupon: Number(coupon) || 0,
      subsidy: Number(subsidy) || 0,
      cashback: 0,
      shippingFee: 0,
      specQty: Number(specQty) || 1,
      specUnit: specUnit.trim() || '件',
    });
  }, [listPrice, fullReduction, coupon, subsidy, specQty, specUnit]);

  const advancedSummary = useMemo(() => {
    const parts: string[] = [];
    if (Number(fullReduction) > 0) parts.push(`满减 ¥${fullReduction}`);
    if (Number(coupon) > 0) parts.push(`券 ¥${coupon}`);
    if (Number(subsidy) > 0) parts.push(`补贴 ¥${subsidy}`);
    if (skuLabel.trim()) parts.push(`SKU: ${skuLabel.trim()}`);
    if ((Number(specQty) && Number(specQty) !== 1) || (specUnit.trim() && specUnit.trim() !== '件')) {
      parts.push(`${specQty || 1} ${specUnit.trim() || '件'}`);
    }
    if (url.trim()) parts.push('含链接');
    return parts.join(' · ');
  }, [fullReduction, coupon, subsidy, skuLabel, specQty, specUnit, url]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalTitle = title.trim() || groupName.trim();
    if (!finalTitle) {
      setHintTone('warn');
      setHint('请填写商品标题或关注组名称');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.ingestOffer({
        groupId: mode === 'existing' ? groupId : undefined,
        groupName: mode === 'new' ? (groupName.trim() || finalTitle) : undefined,
        targetPrice:
          mode === 'new' && targetPrice.trim() ? Number(targetPrice) : undefined,
        platform,
        shopName: shopName.trim(),
        title: finalTitle,
        url: url.trim(),
        skuLabel: skuLabel.trim(),
        skuGroups: skuGroups.length > 0 ? skuGroups : undefined,
        skuOptions: skuOptions.length > 0 ? skuOptions : undefined,
        specQty: Number(specQty) || 1,
        specUnit: specUnit.trim() || '件',
        listPrice: Number(listPrice) || 0,
        fullReduction: Number(fullReduction) || 0,
        coupon: Number(coupon) || 0,
        subsidy: Number(subsidy) || 0,
        isOfficial,
        imageUrl: imageUrl.trim(),
        source: sourceTag ?? (url.trim() ? 'url' : 'manual'),
      });
      await onImported(res.group.id, res.offer);
      onClose();
    } catch (err) {
      setHintTone('error');
      setHint(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label="录入商品报价"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      onPaste={handleGlobalPaste}
    >
      <div className="modal import-modal">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h3 className="modal-title">录入 / 识图</h3>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              任意位置按 <kbd>Ctrl+V</kbd> 可直接贴图识价
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="关闭弹窗"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
        >
          <div className="modal-body">
            <div className="import-tabs" role="tablist" aria-label="录入方式">
              <button
                type="button"
                role="tab"
                aria-selected={entryTab === 'link'}
                className={`import-tab-btn ${entryTab === 'link' ? 'is-active' : ''}`}
                onClick={() => setEntryTab('link')}
              >
                <Link2 size={14} />
                链接 / 口令
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={entryTab === 'screenshot'}
                className={`import-tab-btn ${entryTab === 'screenshot' ? 'is-active' : ''}`}
                onClick={() => setEntryTab('screenshot')}
              >
                <ImagePlus size={14} />
                截图识价
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={entryTab === 'manual'}
                className={`import-tab-btn ${entryTab === 'manual' ? 'is-active' : ''}`}
                onClick={() => setEntryTab('manual')}
              >
                <PenLine size={14} />
                手动录入
              </button>
            </div>

            {entryTab === 'link' && (
              <div className="field">
                <label>粘贴商品链接或 App 分享口令（粘贴后自动识别 · 支持京东 / 淘宝天猫 / 拼多多）</label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
                  <textarea
                    rows={2}
                    style={{ flex: 1 }}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    onPaste={(e) => {
                      const items = e.clipboardData?.items;
                      if (items && Array.from(items).some((it) => it.type.startsWith('image/'))) {
                        return;
                      }
                      const pasted = e.clipboardData?.getData('text') || '';
                      if (pasted.trim() && SHARE_TRIGGER_RE.test(pasted) && !parsing) {
                        setTimeout(() => {
                          void runParse(pasted);
                        }, 0);
                      }
                    }}
                    placeholder="例如：https://item.jd.com/100068229132.html 或 89￥...￥【商品名称】到手价¥1399"
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={parsing || !rawText.trim()}
                    onClick={() => void runParse(rawText)}
                    style={{ flexShrink: 0 }}
                  >
                    {parsing ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />}
                    {parsing ? '识别中...' : '智能识别'}
                  </button>
                </div>
              </div>
            )}

            {entryTab === 'screenshot' && (
              <div
                className={`import-dropzone ${draggingImg ? 'is-dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDraggingImg(true);
                }}
                onDragLeave={() => setDraggingImg(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDraggingImg(false);
                  const file = e.dataTransfer?.files?.[0];
                  if (file) handleImageFile(file);
                }}
              >
                {screenshotPreview ? (
                  <div className="import-preview-strip">
                    <img
                      src={screenshotPreview}
                      alt="待识别截图"
                      className="import-screenshot-thumb"
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {recognizingImg ? '正在调用视觉大模型识别…' : '已载入购物车 / 结算截图'}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                        支持重新上传或直接 <kbd>Ctrl+V</kbd> 替换截图
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                        {recognizingImg ? (
                          <Loader2 size={13} className="spin" />
                        ) : (
                          <ImagePlus size={13} />
                        )}
                        {recognizingImg ? '识图中...' : '换一张'}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          disabled={recognizingImg}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleImageFile(f);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        title="清除截图"
                        disabled={recognizingImg}
                        onClick={() => setScreenshotPreview('')}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="import-dropzone-empty">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <ImagePlus size={20} color="var(--accent-deal)" />
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>
                          拖拽结算页 / 购物车截图到此处，或按 <kbd>Ctrl+V</kbd> 粘贴
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                          自动识别店铺、商品、页面标价、满减、优惠券与补贴明细
                        </div>
                      </div>
                    </div>
                    <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer', flexShrink: 0 }}>
                      <ImagePlus size={14} />
                      选择图片
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        disabled={recognizingImg}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleImageFile(f);
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            {hint && (
              <div className={`import-hint is-${hintTone}`}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, flex: 1 }}>
                  {hintTone === 'success' ? (
                    <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  ) : hintTone === 'warn' || hintTone === 'error' ? (
                    <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  ) : (
                    <Info size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  )}
                  <span>{hint}</span>
                </div>
                {loginNeededPlatform && isDesktopApp() && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={loggingIn || parsing}
                    onClick={() => void handleLoginAndRetryParse()}
                    style={{ flexShrink: 0 }}
                  >
                    {loggingIn ? (
                      <Loader2 size={12} className="spin" />
                    ) : (
                      <LogIn size={12} />
                    )}
                    {loggingIn
                      ? '等待登录...'
                      : `登录${PLATFORM_LABELS[loginNeededPlatform]}并重抓`}
                  </button>
                )}
              </div>
            )}

            {imageUrl && (
              <div className="import-parsed-thumb">
                <ProductThumb src={imageUrl} alt={title || '商品封面'} size={44} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PlatformBadge platform={platform} />
                    {shopName && (
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-primary)' }}>
                        {shopName}
                      </span>
                    )}
                    {skuLabel && (
                      <span className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                        {skuLabel}
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--ink-secondary)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      marginTop: 2,
                    }}
                  >
                    {title || '已抓取商品封面图'}
                  </div>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div className="segmented">
                <button
                  type="button"
                  className={mode === 'new' ? 'active' : ''}
                  onClick={() => setMode('new')}
                >
                  新建关注组
                </button>
                <button
                  type="button"
                  disabled={groups.length === 0}
                  className={mode === 'existing' ? 'active' : ''}
                  onClick={() => setMode('existing')}
                >
                  并入已有关注组
                </button>
              </div>
            </div>

            {mode === 'new' ? (
              <div className="calc-grid">
                <div className="field" style={{ gridColumn: 'span 2' }}>
                  <label>关注组名称</label>
                  <input
                    required
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="例如：Apple AirPods Pro 2"
                  />
                </div>
                <div className="field">
                  <label>心理目标价 (¥，可选)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={targetPrice}
                    onChange={(e) => setTargetPrice(e.target.value)}
                    placeholder="跌破时提醒"
                  />
                </div>
              </div>
            ) : (
              <div className="field">
                <label>选择所属关注组</label>
                <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="calc-grid">
              <div className="field">
                <label>平台</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as Platform)}
                >
                  <option value="jd">京东</option>
                  <option value="tmall">天猫</option>
                  <option value="taobao">淘宝</option>
                  <option value="pdd">拼多多</option>
                  <option value="other">其他渠道</option>
                </select>
              </div>

              <div className="field">
                <label>店铺名称</label>
                <input
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="如：京东自营 / 百亿补贴"
                />
              </div>

              <div className="field">
                <label>页面标价 (¥)</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  value={listPrice}
                  onChange={(e) => setListPrice(e.target.value)}
                  placeholder="0.00"
                />
              </div>
            </div>

            <div className="field">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <label>商品标题</label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 500, color: 'var(--ink-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={isOfficial}
                    onChange={(e) => setIsOfficial(e.target.checked)}
                  />
                  官方旗舰店 / 自营渠道
                </label>
              </div>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="商品完整标题（留空时自动沿用关注组名称）"
              />
            </div>

            <div className="import-advanced-box">
              <button
                type="button"
                className="import-advanced-toggle"
                aria-expanded={detailsExpanded}
                onClick={() => setDetailsExpanded((v) => !v)}
              >
                <span style={{ fontWeight: 600, fontSize: 12.5 }}>
                  优惠与规格细节
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-muted)' }}>
                  <span>{advancedSummary || '选填：满减 / 券 / 补贴 / 规格 / SKU / 链接'}</span>
                  {detailsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </span>
              </button>

              {detailsExpanded && (
                <div className="import-advanced-body">
                  <div className="calc-grid">
                    <div className="field">
                      <label>满减 (¥)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={fullReduction}
                        onChange={(e) => setFullReduction(e.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label>优惠券 (¥)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={coupon}
                        onChange={(e) => setCoupon(e.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label>补贴 (¥)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={subsidy}
                        onChange={(e) => setSubsidy(e.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label>净含量/数量</label>
                      <input
                        type="number"
                        step="0.01"
                        value={specQty}
                        onChange={(e) => setSpecQty(e.target.value)}
                      />
                    </div>

                    <div className="field">
                      <label>规格单位</label>
                      <input
                        value={specUnit}
                        onChange={(e) => setSpecUnit(e.target.value)}
                        placeholder="g / kg / ml / L / 包 / 台"
                      />
                    </div>

                    <div className="field">
                      <label>SKU / 版本备注</label>
                      <input
                        value={skuLabel}
                        onChange={(e) => setSkuLabel(e.target.value)}
                        placeholder="如：256G 黑色"
                      />
                    </div>
                  </div>

                  <div className="field" style={{ marginTop: 10 }}>
                    <label>商品链接</label>
                    <input
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer import-footer">
            <div className="import-net-preview">
              {previewBreakdown ? (
                <>
                  <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>预估到手</span>
                  <strong className="num" style={{ fontSize: 16, color: 'var(--accent-deal)' }}>
                    {formatYuan(previewBreakdown.netPrice)}
                  </strong>
                  {previewBreakdown.totalDiscount > 0 && (
                    <span className="pill pill-deal num" style={{ fontSize: 11 }}>
                      已省 {formatYuan(previewBreakdown.totalDiscount)}
                    </span>
                  )}
                  {previewBreakdown.unitPrice !== null &&
                    previewBreakdown.unitLabel &&
                    !(
                      (Number(specQty) || 1) === 1 &&
                      previewBreakdown.unitLabel === '元/件'
                    ) && (
                      <span className="num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        ({previewBreakdown.unitPrice.toFixed(2)} {previewBreakdown.unitLabel})
                      </span>
                    )}
                </>
              ) : (
                <span style={{ color: 'var(--ink-muted)', fontSize: 12 }}>
                  填写页面标价后实时试算到手价
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? '保存中...' : '保存到关注商品'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
