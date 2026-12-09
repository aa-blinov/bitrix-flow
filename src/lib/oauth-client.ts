import { getDb } from './mongo';
import { postBitrixJson } from './bitrix-request';

const CLIENT_ID = process.env.BITRIX24_CLIENT_ID!;
const CLIENT_SECRET = process.env.BITRIX24_CLIENT_SECRET!;

// Refresh токена если истек
// rejected: токен, который портал только что отклонил. Портал отзывает токен и раньше
// расчётного срока, поэтому по часам его не прощаем: если в базе всё ещё он, обновляем.
// Токен человека живёт в person_tokens, токен портала в user_tokens: обновляем ту запись,
// из которой его взяли.
function tokenSource(member_id: string, asUser?: string) {
  return asUser
    ? { collection: 'person_tokens', filter: { member_id, user_id: asUser } }
    : { collection: 'user_tokens', filter: { member_id } };
}

// Параллельные запросы с протухшим токеном (доска спринтов шлёт три сразу, а прокси задач, дашборд
// и фон обновляли токен портала каждый своей копией) тратили один refresh_token: портал выдаёт
// новый первому, остальным отказ, и экран падал. Обновление токена только здесь, одно на токен,
// остальные ждут его. ponytail: в пределах процесса, приложение одно.
const refreshing = new Map<string, Promise<string>>();

export function refreshToken(
  member_id: string,
  rejected?: string,
  asUser?: string,
): Promise<string> {
  const key = `${member_id}:${asUser || ''}:${rejected || ''}`;
  const running = refreshing.get(key);
  if (running) return running;
  const next = refreshTokenOnce(member_id, rejected, asUser).finally(() => refreshing.delete(key));
  refreshing.set(key, next);
  return next;
}

async function refreshTokenOnce(
  member_id: string,
  rejected?: string,
  asUser?: string,
): Promise<string> {
  const db = await getDb();
  const source = tokenSource(member_id, asUser);
  const token = await db.collection(source.collection).findOne(source.filter);

  if (!token) throw new Error('No token found');

  // Другой запрос уже обновил токен: берём новый, а не тратим refresh_token повторно.
  if (rejected && token.access_token !== rejected) return token.access_token;
  const expiresAt = new Date(token.updated_at).getTime() + token.expires_in * 1000;
  if (!rejected && Date.now() < expiresAt - 60000) {
    return token.access_token;
  }

  // Refresh
  const res = await fetch('https://oauth.bitrix.info/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: token.refresh_token,
    }),
  });

  const newTokens = await res.json();

  if (newTokens.error) {
    // refresh_token уже потратил кто-то другой (второй контейнер на деплое, вход заново): если
    // в базе появился новый токен, он и есть ответ.
    const fresh = await db.collection(source.collection).findOne(source.filter);
    if (fresh?.access_token && fresh.access_token !== token.access_token) return fresh.access_token;
    throw new Error(newTokens.error_description || newTokens.error);
  }

  await db.collection(source.collection).updateOne(source.filter, {
    $set: {
      access_token: newTokens.access_token,
      refresh_token: newTokens.refresh_token,
      expires_in: newTokens.expires_in,
      updated_at: new Date(),
    },
  });

  return newTokens.access_token;
}

// Вызов API от имени пользователя
export async function bx24OAuth(
  member_id: string,
  method: string,
  params: Record<string, any> | unknown[] = {},
  // Гонку по нескольким адресам портала включаем только для чтения: часть
  // адресов регулярно не отвечает, и одиночная попытка роняла фоновый проход.
  // v3 — адрес rest/api (у этих методов другой набор полей), json — тело
  // запроса уходит JSON-объектом, а не формой.
  // asUser: id пользователя Битрикса, от чьего имени вызов. Без него идёт токен портала,
  // это только для фона (зеркало, сбор часов, события).
  options: { parallel?: boolean; v3?: boolean; json?: boolean; asUser?: string } = {},
): Promise<any> {
  const db = await getDb();
  const source = tokenSource(member_id, options.asUser);
  const token = await db.collection(source.collection).findOne(source.filter);

  // Без своего токена человек не действует через чужой: это ошибка, а не запасной путь.
  if (!token) throw Object.assign(new Error('No token for user'), { portalCode: 'NO_TOKEN' });

  const call = (accessToken: string) => {
    // REST 3.0 читает auth из JSON-body. Старые методы по-прежнему принимают
    // токен в query, поэтому менять их контракт нельзя.
    const requestParams =
      options.v3 && !Array.isArray(params) ? { ...params, auth: accessToken } : params;
    const url = `https://${token.domain}/${options.v3 ? 'rest/api' : 'rest'}/${method}${
      options.v3 ? '' : `?auth=${accessToken}`
    }`;
    return postBitrixJson(
      url,
      requestParams,
      options.json ?? Array.isArray(params),
      options.parallel === true,
    );
  };

  // Ответ портала обязан быть объектом: на null обращение к data.error упало бы
  // TypeError, а его обвязка приняла бы за точный отказ, хотя мутация могла пройти.
  const checked = async (accessToken: string) => {
    const body = await call(accessToken);
    if (!body || typeof body !== 'object') throw new Error('BITRIX24_INVALID_RESPONSE');
    return body;
  };
  let data = await checked(token.access_token);
  const errorCode = (body: any) =>
    typeof body.error === 'object' && body.error !== null ? body.error.code : body.error;
  if (errorCode(data) === 'expired_token' || errorCode(data) === 'invalid_token') {
    data = await checked(await refreshToken(member_id, token.access_token, options.asUser));
  }
  // Код ошибки портала идёт отдельным полем: по нему вызывающий отличает «нет доступа»
  // от прочих отказов. Не code: так Node называет ошибки сети.
  if (data.error) {
    const message =
      typeof data.error === 'object' && data.error !== null
        ? data.error.message || data.error.code
        : data.error_description || data.error;
    throw Object.assign(new Error(String(message)), { portalCode: String(errorCode(data)) });
  }
  return data.result;
}
