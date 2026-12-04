'use client';
import { useEffect } from 'react';

// Только в проде: в dev воркер кэшировал бы чанки, которые меняются на каждую правку.
export default function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  }, []);
  return null;
}
