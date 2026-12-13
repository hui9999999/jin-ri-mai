import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Wand2, X } from 'lucide-react';
import { api } from '../api';
import type { GroupSummary, Platform, PlatformOffer } from '@shared/types';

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
  source?: 'manual' | 'bookmarklet' | 'extension' | 'playwright' | 'screenshot' | 'smzdm' | 'url';
}

interface QuickImportModalProps {
  open: boolean;
  groups: GroupSummary[];
  prefill: ImportPrefill | null;
  onClose: () => void;
  onImported: (groupId: string, createdOffer?: PlatformOffer) => Promise<void>;
}

export function QuickImportModal({
  open,
  groups,
  prefill,
  onClose,
  onImported,
}: QuickImportModalProps) {
  const [rawText, setRawText] = useState('');
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [groupId, setGroupId] = useState('');
  const [groupName, setGroupName] = useState('');
  const [targetPrice, setTargetPrice] = useState('');

  const [platform, setPlatform] = useState<Platform>('jd');
  const [shopName, setShopName] = useState('');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [skuLabel, setSkuLabel] = useState('');
  const [specQty, setSpecQty] = useState('1');
  const [specUnit, setSpecUnit] = useState('件');
  const [listPrice, setListPrice] = useState('');
  const [fullReduction, setFullReduction] = useState('0');
  const [coupon, setCoupon] = useState('0');
  const [subsidy, setSubsidy] = useState('0');
  const [isOfficial, setIsOfficial] = useState(false);

  const [parsing, setParsing] = useState(false);
  const [recognizingImg, setRecognizingImg] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [hint, setHint] = useState('');
  const [sourceTag, setSourceTag] = useState<ImportPrefill['source']>('manual');
  const groupsRef = useRef(groups);
  groupsRef.current = groups;

  useEffect(() => {
    if (!open) return;
    setHint('');
    const p = prefill ?? {};
    const curGroups = groupsRef.current;
    setSourceTag(p.source ?? 'manual');
    setRawText(p.rawText ?? '');
    if (p.targetGroupId) {
      setMode('existing');
      setGroupId(p.targetGroupId);
    } else if (curGroups.length > 0 && p.source === 'bookmarklet') {
      setMode('new');
      setGroupId(curGroups[0].id);
    } else {
      setMode('new');
      setGroupId(curGroups[0]?.id ?? '');
    }

    setPlatform(p.platform ?? 'jd');
    setTitle(p.title ?? '');
    setGroupName(p.title ?? '');
    setTargetPrice('');
    setUrl(p.url ?? '');
    setShopName(p.shopName ?? '');
    setSkuLabel(p.skuLabel ?? '');
    setSpecQty(p.specQty ? String(p.specQty) : '1');
    setSpecUnit(p.specUnit ?? '件');
    setListPrice(p.price !== undefined && p.price !== null ? String(p.price) : '');
    setFullReduction('0');
    setCoupon(p.coupon ? String(p.coupon) : '0');
    setSubsidy('0');
    setIsOfficial(Boolean(p.shopName && /自营|官方|旗舰/.test(p.shopName)));

    if (p.rawText && !p.title) {
      void runParse(p.rawText, true);
    }
  }, [open, prefill]);

  const runParse = async (textToParse: string, replaceGroupName = false) => {
    const clean = textToParse.trim();
    if (!clean) return;
    setParsing(true);
    setHint('');
    try {
      const { parsed, metadata } = await api.parseShareInput(clean, true);
      setPlatform(parsed.platform);
      if (parsed.url) setUrl(parsed.url);
      if (parsed.title) {
        setTitle(parsed.title);
        setGroupName((prev) => (replaceGroupName || !prev ? parsed.title : prev));
      }
      if (parsed.shopName) setShopName(parsed.shopName);
      if (parsed.price !== null) setListPrice(String(parsed.price));
      if (parsed.couponHint !== null) setCoupon(String(parsed.couponHint));
      if (parsed.specQty !== null) setSpecQty(String(parsed.specQty));
      if (parsed.specUnit) setSpecUnit(parsed.specUnit);

      if (metadata && !metadata.ok && metadata.error) {
        setHint(metadata.error);
      } else if (metadata?.ok) {
        setHint('已识别商品链接与基础信息，请核对标价及可用优惠券后保存（同链接会自动去重更新）。');
      } else {
        setHint('已从粘贴文本提取商品信息，请核对后保存。');
      }
    } catch (err) {
      setHint(err instanceof Error ? err.message : '解析失败，请手动填写');
    } finally {
      setParsing(false);
    }
  };

  const handleImageFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setRecognizingImg(true);
      setHint('正在调用视觉大模型识别购物车/结算截图价格...');
      try {
        const res = await api.parseScreenshot(dataUrl);
        if (res.ok && res.parsed) {
          const d = res.parsed;
          setPlatform(d.platform);
          setTitle(d.title);
          if (!groupName) setGroupName(d.title);
          if (d.shopName) setShopName(d.shopName);
          if (d.skuLabel) setSkuLabel(d.skuLabel);
          if (d.listPrice !== null) setListPrice(String(d.listPrice));
          else if (d.netPrice !== null) setListPrice(String(d.netPrice));
          setFullReduction(String(d.fullReduction || 0));
          setCoupon(String(d.coupon || 0));
          setSubsidy(String(d.subsidy || 0));
          if (d.specQty) setSpecQty(String(d.specQty));
          if (d.specUnit) setSpecUnit(d.specUnit);
          setSourceTag('screenshot');
          setHint(
            `截图识别完成${d.netPrice ? `（实付 ¥${d.netPrice}）` : ''}，请核对各项字段后保存。`
          );
        } else {
          setHint(res.error || '截图识价未返回结果');
        }
      } catch (err) {
        setHint(err instanceof Error ? err.message : '截图识别失败');
      } finally {
        setRecognizingImg(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalTitle = title.trim() || groupName.trim();
    if (!finalTitle) {
      setHint('请填写商品标题或比价组名称');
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
        specQty: Number(specQty) || 1,
        specUnit: specUnit.trim() || '件',
        listPrice: Number(listPrice) || 0,
        fullReduction: Number(fullReduction) || 0,
        coupon: Number(coupon) || 0,
        subsidy: Number(subsidy) || 0,
        isOfficial,
        imageUrl: prefill?.imageUrl || '',
        source: sourceTag ?? (url.trim() ? 'url' : 'manual'),
      });
      await onImported(res.group.id, res.offer);
      onClose();
    } catch (err) {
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
      onPaste={handlePaste}
    >
      <div className="modal">
        <div className="modal-header">
          <h3 className="modal-title">录入商品 / 报价</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div className="modal-body">
            <div className="paste-zone">
              <div style={{ fontSize: 12.5 }}>
                <div style={{ fontWeight: 600 }}>购物车 / 结算页截图识价</div>
                <div style={{ color: 'var(--ink-muted)', fontSize: 12 }}>
                  直接在此弹窗按 <kbd>Ctrl+V</kbd> 粘贴截图，或选择图片文件自动提取标价/券/实付价
                </div>
              </div>
              <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                <ImagePlus size={14} />
                {recognizingImg ? '识图中...' : '上传截图'}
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

            <div className="field">
              <label>粘贴商品链接或 App 分享口令（支持京东 / 淘宝天猫 / 拼多多）</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <textarea
                  rows={2}
                  style={{ flex: 1 }}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="例如：https://item.jd.com/100068229132.html 或 89￥...￥【商品名称】到手价¥1399"
                />
                <button
                  type="button"
                  className="btn"
                  disabled={parsing || !rawText.trim()}
                  onClick={() => void runParse(rawText)}
                >
                  <Wand2 size={14} />
                  {parsing ? '识别中...' : '智能识别'}
                </button>
              </div>
            </div>

            {hint && (
              <div
                style={{
                  fontSize: 12.5,
                  padding: '8px 11px',
                  borderRadius: 6,
                  background: 'var(--bg-subtle)',
                  color: 'var(--ink-secondary)',
                }}
              >
                {hint}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div className="segmented">
                <button
                  type="button"
                  className={mode === 'new' ? 'active' : ''}
                  onClick={() => setMode('new')}
                >
                  新建比价组
                </button>
                <button
                  type="button"
                  disabled={groups.length === 0}
                  className={mode === 'existing' ? 'active' : ''}
                  onClick={() => setMode('existing')}
                >
                  归入已有比价组
                </button>
              </div>
            </div>

            {mode === 'new' ? (
              <div className="calc-grid">
                <div className="field" style={{ gridColumn: 'span 2' }}>
                  <label>比价组名称</label>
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
                <label>选择所属比价组</label>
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

            <div className="field">
              <label>商品标题</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="商品完整标题"
              />
            </div>

            <div className="field">
              <label>商品链接</label>
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={isOfficial}
                onChange={(e) => setIsOfficial(e.target.checked)}
              />
              官方旗舰店 / 自营渠道
            </label>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? '保存中...' : '保存到比价账本'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
