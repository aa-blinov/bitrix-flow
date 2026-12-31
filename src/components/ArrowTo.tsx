import { ArrowRight } from 'lucide-react';

/** Стрелка «из - в» иконкой: символ в шрифте интерфейса мелкий и сидит ниже строки. */
export default function ArrowTo() {
  return (
    <>
      <ArrowRight
        className="mx-1 inline size-3.5 align-[-0.15em]"
        strokeWidth={1.7}
        aria-hidden="true"
      />
      {/* Скринридеру и копированию нужен текст, иначе две даты слипаются. */}
      <span className="sr-only"> → </span>
    </>
  );
}
