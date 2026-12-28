'use client';

import { useId, useState } from 'react';

import { Input, Label } from '@/components/ui';
import { hawaiiDay } from '@/lib/workTimer/format';

/** The last seven Hawaii days to begin with. */
export function useDateRange() {
  const [from, setFrom] = useState(() => hawaiiDay(new Date(), 6));
  const [to, setTo] = useState(() => hawaiiDay(new Date()));
  return { from, to, setFrom, setTo };
}

export function DateRange({ from, to, setFrom, setTo }: ReturnType<typeof useDateRange>) {
  const id = useId();
  return (
    <div className="flex flex-wrap gap-3">
      <div className="space-y-1">
        <Label htmlFor={`${id}-from`}>From</Label>
        <Input id={`${id}-from`} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-to`}>To</Label>
        <Input id={`${id}-to`} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
      </div>
    </div>
  );
}
