import LoadingState from '@/components/LoadingState';

// Граница загрузки нужна, чтобы переход по меню отвечал сразу: без неё страница висела прежней
// до конца серверного рендера, и казалось, что нажатие не прошло.
export default function Loading() {
  return <LoadingState />;
}
