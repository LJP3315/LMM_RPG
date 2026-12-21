import { FACT_CATEGORY_ORDER, factCategoryLabel } from '@/config/story';

/**
 * 把 GET /memory 的响应整理成面板使用的稳定结构：
 * - 只保留带 id 的事实对象；
 * - summary 统一为字符串；
 * - 其余字段缺失时给出安全默认值。
 */
export function normalizeMemoryView(data) {
  const source = data && typeof data === 'object' ? data : {};
  const facts = Array.isArray(source.facts)
    ? source.facts.filter(
        (fact) => fact && typeof fact === 'object' && typeof fact.id === 'string' && fact.id,
      )
    : [];
  return {
    summary: typeof source.summary === 'string' ? source.summary : '',
    facts,
    lastExtractedAt: typeof source.lastExtractedAt === 'string' ? source.lastExtractedAt : null,
    turnsSinceExtraction: Number.isFinite(source.turnsSinceExtraction)
      ? Math.max(0, Math.trunc(source.turnsSinceExtraction))
      : 0,
    limits: source.limits && typeof source.limits === 'object' ? source.limits : null,
  };
}

/**
 * 按分类分组：先按 FACT_CATEGORY_ORDER 输出已知分类，未知分类排在最后，
 * 空分类不产生分组。每组为 { category, label, facts }。
 */
export function groupFactsByCategory(facts) {
  const list = Array.isArray(facts) ? facts.filter((fact) => fact && typeof fact === 'object') : [];
  const buckets = new Map();
  for (const fact of list) {
    const category =
      typeof fact.category === 'string' && fact.category.trim() ? fact.category.trim() : 'other';
    if (!buckets.has(category)) buckets.set(category, []);
    buckets.get(category).push(fact);
  }
  const groups = [];
  for (const category of FACT_CATEGORY_ORDER) {
    const groupFacts = buckets.get(category);
    if (!groupFacts || groupFacts.length === 0) continue;
    groups.push({ category, label: factCategoryLabel(category), facts: groupFacts });
    buckets.delete(category);
  }
  for (const [category, groupFacts] of buckets) {
    if (!groupFacts.length) continue;
    groups.push({ category, label: factCategoryLabel(category), facts: groupFacts });
  }
  return groups;
}

/** 记忆里是否还有可展示 / 可清空的内容 */
export function hasMemoryContent(memory) {
  if (!memory || typeof memory !== 'object') return false;
  const summary = typeof memory.summary === 'string' ? memory.summary.trim() : '';
  const facts = Array.isArray(memory.facts) ? memory.facts.length : 0;
  return Boolean(summary) || facts > 0;
}

/** 删除单条事实后的新记忆对象（不修改入参） */
export function removeFactFromMemory(memory, factId) {
  if (!memory || typeof memory !== 'object' || !Array.isArray(memory.facts)) return memory;
  return { ...memory, facts: memory.facts.filter((fact) => fact && fact.id !== factId) };
}

/** 清空后的新记忆对象（不修改入参；保留抽取时间与计数） */
export function clearMemoryView(memory) {
  if (!memory || typeof memory !== 'object') return memory;
  return { ...memory, summary: '', facts: [] };
}
