import LoginForm from '@/components/LoginForm';
import { safeNext } from '@/lib/login-cookie';

export const dynamic = 'force-dynamic';

// Путь возврата читаем на сервере: ссылка «Войти через Битрикс» рендерится здесь, а из
// window её собрать нельзя, и в HTML уходил next=/, который гидрация не исправляет.
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return <LoginForm passwordLogin={process.env.MOCK_B24 === '1'} next={safeNext(next)} />;
}
