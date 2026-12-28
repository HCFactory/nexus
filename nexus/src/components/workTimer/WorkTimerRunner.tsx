'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

import { keepContact, readContactText, subscribeToContact, type Contact, type ContactProblem } from '@/lib/workTimer/contact';

const MESSAGES: Record<ContactProblem, string> = {
  no_permission: 'Your timer will stop soon: Chrome is not allowed to tell Nexus when you are away. Allow "Your device use" in the site settings, then reload.',
  signed_out: 'Your timer will stop soon: you are signed out. Sign in again to keep it running.',
  offline: 'Nexus cannot be reached. Your timer stops if this lasts 10 minutes.',
  tracking_off: 'Time tracking was turned off for you. Your timer will stop within 10 minutes.',
};

/** Keeps a timer started in this browser running from any Nexus page. Shows only problems. */
export function WorkTimerRunner({ userId }: { userId: string }) {
  const text = useSyncExternalStore(subscribeToContact, readContactText, () => null);
  const [problem, setProblem] = useState<ContactProblem | null>(null);

  useEffect(() => {
    const contact = text ? (JSON.parse(text) as Contact) : null;
    if (contact?.userId !== userId) return;
    const stop = keepContact(contact, setProblem);
    return () => {
      stop();
      setProblem(null);
    };
  }, [text, userId]);

  if (!problem) return null;
  return (
    <p role="alert" className="border-b border-border bg-warning-subtle px-4 py-2 text-sm text-foreground lg:px-6">
      {MESSAGES[problem]}
    </p>
  );
}
