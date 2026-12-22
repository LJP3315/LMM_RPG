import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const afterstoryView = read('./AfterstoryView.vue');
const chatView = read('./ChatView.vue');
const routerSource = read('../router/index.js');

describe('AfterstoryView template contract', () => {
  it('renders the banner, frozen sidebar and memory entry', () => {
    expect(afterstoryView).toContain('后日谈 · {{ endingTitle }}');
    expect(afterstoryView).toContain('本次对话与记忆不会保留');
    expect(afterstoryView).toContain('返回结局');
    expect(afterstoryView).toContain('已定格');
    expect(afterstoryView).toContain('/ 100');
    expect(afterstoryView).toContain('TA 记得的你');
    expect(afterstoryView).toContain('afterstory-banner--mobile');
  });

  it('does not expose save, export or new-story actions', () => {
    expect(afterstoryView).not.toMatch(/存档|导出|开始新故事/);
  });

  it('guards route leaves and deletes the temporary branch', () => {
    expect(afterstoryView).toContain('onBeforeRouteLeave');
    expect(afterstoryView).toContain('await store.leave()');
    expect(afterstoryView).toContain('返回结局后，本次后日谈的对话与记忆都不会保留。确定返回吗？');
    expect(afterstoryView).toContain('store.leaving');
  });

  it('resolves the return destination before leave clears the clue', () => {
    const start = afterstoryView.indexOf('async function executeLeave');
    const end = afterstoryView.indexOf('async function requestLeave', start);
    const body = afterstoryView.slice(start, end);
    const routeAt = body.indexOf('endingRoute()');
    const leaveAt = body.indexOf('await store.leave()');
    expect(body).toContain('const destination');
    expect(routeAt).toBeGreaterThan(-1);
    expect(routeAt).toBeLessThan(leaveAt);
  });

  it('hydrates on refresh and suspends streaming on unmount', () => {
    expect(afterstoryView).toContain('store.hydrate(');
    expect(afterstoryView).toContain('store.resumeStreaming()');
    expect(afterstoryView).toContain('store.suspendStreaming()');
  });

  it('locks input at the limit and uses the afterstory memory panel', () => {
    expect(afterstoryView).toContain('本次后日谈已达上限，请返回结局');
    expect(afterstoryView).toContain('mode="afterstory"');
    expect(afterstoryView).toContain(':afterstory-id="store.afterstoryId"');
  });

  it('maps missing and failed states to user-facing copy', () => {
    expect(afterstoryView).toContain('后日谈已结束');
    expect(afterstoryView).toContain('后日谈暂时打不开');
    expect(afterstoryView).toContain('已停止生成');
    expect(afterstoryView).toContain('回应没能送达');
  });
});

describe('afterstory route and ChatView wiring', () => {
  it('registers the afterstory route', () => {
    expect(routerSource).toContain("path: '/afterstory/:afterstoryId'");
    expect(routerSource).toContain("name: 'afterstory'");
    expect(routerSource).toContain('@/views/AfterstoryView.vue');
    expect(routerSource).toContain('requiresPlayer: true');
  });

  it('lets the ending screen enter afterstory and restore via session query', () => {
    expect(chatView).toContain('useAfterstoryStore');
    expect(chatView).toContain('afterstoryStore.enter(sid)');
    expect(chatView).toContain("name: 'afterstory'");
    expect(chatView).toContain('getSession');
    expect(chatView).toContain('route.query.session');
  });
});
