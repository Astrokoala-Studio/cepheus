// Component taxonomy for the diagram view. A model keeps its own vocabulary;
// these keys only decide the icon, the accent and the legend grouping, so an
// unknown or missing kind stays a neutral component instead of inventing one.

const GLYPH = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const KINDS = {
  frontend: {
    zh: '前端', en: 'Frontend', color: 'var(--cp-series-1)',
    icon: GLYPH('<rect x="3.5" y="4.5" width="17" height="13" rx="2"/><path d="M3.5 9h17"/><path d="M6.4 6.7h1.1M9.1 6.7h1.1"/>'),
  },
  backend: {
    zh: '服务', en: 'Service', color: 'var(--cp-series-3)',
    icon: GLYPH('<rect x="4" y="4" width="16" height="6" rx="1.7"/><rect x="4" y="14" width="16" height="6" rx="1.7"/><path d="M7.6 7h.02M7.6 17h.02"/>'),
  },
  database: {
    zh: '数据', en: 'Data', color: 'var(--cp-series-2)',
    icon: GLYPH('<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6"/><path d="M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6"/>'),
  },
  cloud: {
    zh: '云资源', en: 'Cloud', color: 'var(--cp-warning)',
    icon: GLYPH('<path d="M7.7 18h9a3.6 3.6 0 0 0 .4-7.2 5.2 5.2 0 0 0-10-1.3A3.9 3.9 0 0 0 7.7 18Z"/>'),
  },
  security: {
    zh: '安全', en: 'Security', color: 'var(--cp-danger)',
    icon: GLYPH('<path d="M12 3.6 19 6v6.1c0 4-3 6.9-7 8.3-4-1.4-7-4.3-7-8.3V6l7-2.4Z"/><path d="m9.2 12.3 1.9 1.9 3.7-4"/>'),
  },
  messagebus: {
    zh: '消息', en: 'Messaging', color: 'var(--cp-series-4)',
    icon: GLYPH('<path d="M4 8h13l-3-3"/><path d="M20 16H7l3 3"/>'),
  },
  external: {
    zh: '外部', en: 'External', color: 'var(--cp-muted)',
    icon: GLYPH('<circle cx="12" cy="12" r="8"/><path d="M4.2 12h15.6"/><path d="M12 4a13.5 13.5 0 0 1 0 16 13.5 13.5 0 0 1 0-16Z"/>'),
  },
  other: {
    zh: '组件', en: 'Component', color: 'var(--cp-line-strong)',
    icon: GLYPH('<rect x="5" y="5" width="14" height="14" rx="3.4"/><path d="M9.4 12h5.2"/>'),
  },
};

export const KIND_ORDER = ['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external', 'other'];

const ALIASES = {
  messagebus: ['messagebus', 'message-bus', 'bus', 'queue', 'mq', 'kafka', 'rabbitmq', 'pubsub', 'event', 'stream', '消息', '总线', '队列', '事件', '异步', '订阅'],
  database: ['database', 'db', 'store', 'storage', 'cache', 'redis', 'postgres', 'postgresql', 'mysql', 'sqlite', 'mongodb', 'mongo', 'sql', '数据', '数据库', '存储', '缓存', '表', '索引'],
  cloud: ['cloud', 'infra', 'infrastructure', 'deploy', 'cluster', 'k8s', '云', '基础设施', '部署', '运维', '集群', '主机', '容器'],
  security: ['security', 'auth', 'policy', 'iam', 'acl', '安全', '鉴权', '认证', '授权', '权限', '策略', '审计', '风控'],
  frontend: ['frontend', 'front-end', 'web', 'ui', 'ux', 'client', 'app', 'browser', '前端', '页面', '界面', '客户端', '网页', '入口'],
  external: ['external', 'third-party', 'thirdparty', 'actor', 'user', 'partner', 'vendor', '外部', '第三方', '用户', '参与者', '系统外', '人工'],
  backend: ['backend', 'back-end', 'service', 'api', 'server', 'worker', 'job', 'handler', 'runtime', 'gateway', '后端', '服务', '应用', '逻辑', '处理', '接口', '网关', '任务'],
};

const asciiPattern = (alias) => new RegExp(`(^|[^a-z0-9])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);
const ascii = (value) => /^[a-z0-9-]+$/.test(value);

export function classifyKind(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return 'other';
  if (Object.hasOwn(KINDS, raw)) return raw;
  for (const [kind, aliases] of Object.entries(ALIASES)) {
    if (aliases.some((alias) => ascii(alias) ? asciiPattern(alias).test(raw) : raw === alias)) return kind;
  }
  for (const [kind, aliases] of Object.entries(ALIASES)) {
    if (aliases.some((alias) => !ascii(alias) && raw.includes(alias))) return kind;
  }
  return 'other';
}

export function classifyBoundary(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return /security|policy|trust|isolat|安全|权限|信任|隔离|合规|风控/.test(raw) ? 'security' : 'region';
}

const VARIANT_ALIASES = {
  emphasis: ['emphasis', 'primary', 'main', 'strong', '关键', '主', '强调', '主要', '核心', '重点'],
  security: ['security', 'policy', 'auth', '安全', '鉴权', '认证', '授权', '权限', '策略', '审计', '风控'],
  dashed: ['dashed', 'dash', 'async', 'batch', 'retry', 'fallback', '异步', '批量', '定时', '延迟', '补偿', '回退', '重试', '离线'],
};

export function classifyVariant(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw || raw === 'default' || raw === 'normal' || raw === '普通' || raw === '默认') return 'default';
  if (VARIANT_ALIASES.emphasis.includes(raw)) return 'emphasis';
  if (VARIANT_ALIASES.security.includes(raw)) return 'security';
  if (VARIANT_ALIASES.dashed.includes(raw)) return 'dashed';
  for (const [variant, aliases] of Object.entries(VARIANT_ALIASES)) {
    if (aliases.some((alias) => ascii(alias) ? asciiPattern(alias).test(raw) : raw.includes(alias))) return variant;
  }
  return 'default';
}

export const VARIANTS = {
  default: { zh: '连接', en: 'Connection', color: 'var(--cp-muted)' },
  emphasis: { zh: '主链路', en: 'Main path', color: 'var(--cp-accent-ink)' },
  security: { zh: '安全检查', en: 'Gate', color: 'var(--cp-danger-ink)' },
  dashed: { zh: '异步 / 可选', en: 'Async / optional', color: 'var(--cp-muted)' },
};