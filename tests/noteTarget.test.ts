import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanKeywordForGroupName,
  resolveNoteTarget,
  suggestNewGroupName,
  type NoteTargetCandidate,
} from '../shared/noteTarget.js';

const WATCH_KEYWORDS = [
  '华为WATCH D 血压手表 国补',
  '小米Watch H1 E 腕部血压记录仪',
  '华为WATCH D2 动态血压',
];

const WATCH_QUESTION = '想给父母买智能血压手表，华为WATCH D 和小米Watch H1 E 怎么选？';

test('resolveNoteTarget returns unmatched when unbound watch chat has only unrelated groups', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g1', name: '联想小新Pro 14 2024 锐龙7 8845H 32G 1T', category: '数码家电', status: 'watching' },
    { id: 'g2', name: '戴森 HD15 吹风机', category: '个护家电', status: 'watching' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: null,
    groups,
    suggestedKeywords: WATCH_KEYWORDS,
    userQuestion: WATCH_QUESTION,
    assistantContent: '一句话决策：血压+心电都要 -> 华为WATCH D；要续航 -> 小米H1 E。',
    sessionTitle: '新对话',
  });
  assert.equal(res.mode, 'unmatched');
  assert.equal(res.recommendedGroup, null);
  assert.equal(res.suggestedNewGroupName, '华为WATCH D 血压手表');
});

test('resolveNoteTarget does not match same-brand groups in different product domains', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g_laptop', name: '华为 MateBook 14 2024', category: '数码家电', status: 'watching' },
    { id: 'g_phone', name: '小米 15 Pro', category: '数码家电', status: 'watching' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: null,
    groups,
    suggestedKeywords: WATCH_KEYWORDS,
    userQuestion: WATCH_QUESTION,
  });
  assert.equal(res.mode, 'unmatched');
  assert.equal(res.recommendedGroup, null);
});

test('resolveNoteTarget does not match rival-brand watch groups', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g_apple', name: 'Apple Watch Ultra 2', category: '数码家电', status: 'watching' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: null,
    groups,
    suggestedKeywords: WATCH_KEYWORDS,
    userQuestion: WATCH_QUESTION,
  });
  assert.equal(res.mode, 'unmatched');
  assert.equal(res.recommendedGroup, null);
});

test('resolveNoteTarget ignores incidental mentions in assistantContent caveats', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g_cuff', name: '欧姆龙上臂式血压计', category: '健康医疗', status: 'watching' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: null,
    groups,
    suggestedKeywords: WATCH_KEYWORDS,
    userQuestion: WATCH_QUESTION,
    assistantContent: '避坑提醒：第一次用建议和家里上臂式血压计对比校准，建立信心。',
  });
  assert.equal(res.mode, 'unmatched');
  assert.equal(res.recommendedGroup, null);
});

test('resolveNoteTarget matches an existing matching watch group', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g_laptop', name: '联想小新Pro 14 2024 锐龙7 8845H 32G 1T', status: 'watching' },
    { id: 'g_watch', name: '华为WATCH D2 血压手表', status: 'watching' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: null,
    groups,
    suggestedKeywords: WATCH_KEYWORDS,
    userQuestion: WATCH_QUESTION,
  });
  assert.equal(res.mode, 'matched');
  assert.equal(res.recommendedGroup?.id, 'g_watch');
});

test('resolveNoteTarget matches a generic non-branded watch group', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g_laptop', name: '联想小新Pro 14 2024', status: 'watching' },
    { id: 'g_generic', name: '父母血压手表对比', status: 'watching' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: null,
    groups,
    suggestedKeywords: WATCH_KEYWORDS,
    userQuestion: WATCH_QUESTION,
  });
  assert.equal(res.mode, 'matched');
  assert.equal(res.recommendedGroup?.id, 'g_generic');
});

test('resolveNoteTarget never auto-matches archived groups', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g_arch', name: '华为WATCH D2 血压手表', status: 'archived' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: null,
    groups,
    suggestedKeywords: WATCH_KEYWORDS,
    userQuestion: WATCH_QUESTION,
  });
  assert.equal(res.mode, 'unmatched');
  assert.equal(res.recommendedGroup, null);
});

test('resolveNoteTarget prioritizes explicit boundGroupId even on generic follow-up', () => {
  const groups: NoteTargetCandidate[] = [
    { id: 'g_laptop', name: '联想小新Pro 14 2024 锐龙7 8845H 32G 1T', status: 'watching' },
    { id: 'g_watch', name: '华为WATCH D2 血压手表', status: 'watching' },
  ];
  const res = resolveNoteTarget({
    boundGroupId: 'g_laptop',
    groups,
    suggestedKeywords: [],
    userQuestion: '16G 还是 32G 够用？',
  });
  assert.equal(res.mode, 'bound');
  assert.equal(res.recommendedGroup?.id, 'g_laptop');
});

test('suggestNewGroupName cleans promo noise, skips 新对话, and falls back cleanly', () => {
  assert.equal(cleanKeywordForGroupName('华为WATCH D 血压手表 国补'), '华为WATCH D 血压手表');
  assert.equal(
    suggestNewGroupName({
      suggestedKeywords: ['华为WATCH D 血压手表 国补'],
      userQuestion: '想给父母买智能手表',
      sessionTitle: '新对话',
    }),
    '华为WATCH D 血压手表'
  );
  assert.equal(
    suggestNewGroupName({
      suggestedKeywords: [],
      userQuestion: '想给父母买智能血压手表，预算1500内',
      sessionTitle: '新对话',
    }),
    '智能血压手表 预算1500内'
  );
  assert.equal(
    suggestNewGroupName({
      suggestedKeywords: [],
      userQuestion: '',
      sessionTitle: '新对话',
    }),
    'AI 选购备忘'
  );
});
