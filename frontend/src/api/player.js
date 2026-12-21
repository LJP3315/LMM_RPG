import { request } from '@/api/http';

/** 读取（首次会创建）当前玩家档案与索引摘要 */
export function fetchPlayer() {
  return request({ url: '/player', method: 'GET' });
}

/** 删除当前玩家的全部云端数据（需要输入强确认文本 DELETE） */
export function deletePlayer(confirmText = 'DELETE') {
  return request({ url: '/player', method: 'DELETE', data: { confirm: confirmText } });
}
