import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { User } from '@/types/database';
import { AppNav } from './AppNav';

vi.mock('next/navigation', () => ({ usePathname: () => '/customers' }));
afterEach(cleanup);

const admin = {
  id: 'u', email: 'u@x.com', display_name: 'U', role: 'admin', organization_id: 'org-1', active_bc_connection_id: null,
  permissions: null, permissions_version: 1, permissions_updated_at: null, created_at: '', updated_at: '',
} as User;

// The page never moves when the collapsed sidebar is hovered or un-hovered:
// on desktop the collapsed sidebar floats over the page, and a 64px placeholder
// holds its place the whole time (not just while hovered).
describe('AppNav hover on the collapsed sidebar', () => {
  const setup = () => {
    const { container } = render(<AppNav user={admin} collapsed onCollapse={() => undefined} />);
    const aside = container.querySelector('aside')!;
    const placeholder = () => container.querySelector('[data-sidebar-placeholder]');
    return { aside, placeholder };
  };

  it('keeps the placeholder and the floating sidebar before, during and after hover', () => {
    const { aside, placeholder } = setup();
    expect(placeholder()).not.toBeNull();
    expect(aside).toHaveClass('lg:fixed');

    fireEvent.mouseEnter(aside);
    expect(placeholder()).not.toBeNull();
    expect(aside).toHaveClass('lg:fixed');
    expect(aside.style.width).toBe('200px');

    fireEvent.mouseLeave(aside);
    expect(placeholder()).not.toBeNull();
    expect(aside).toHaveClass('lg:fixed');
    expect(aside.style.width).toBe('');
  });

  it('an expanded sidebar stays in the page layout with no placeholder', () => {
    const { container } = render(<AppNav user={admin} collapsed={false} onCollapse={() => undefined} />);
    expect(container.querySelector('[data-sidebar-placeholder]')).toBeNull();
    expect(container.querySelector('aside')).not.toHaveClass('lg:fixed');
  });
});

describe('AppNav menu button while hovered', () => {
  it('collapsing with the menu button shrinks it right away, even with the mouse still over it', () => {
    const { container, getByRole, rerender } = render(<AppNav user={admin} collapsed={false} onCollapse={() => undefined} />);
    const aside = container.querySelector('aside')!;
    fireEvent.mouseEnter(aside);
    fireEvent.click(getByRole('button', { name: 'Toggle sidebar' }));
    rerender(<AppNav user={admin} collapsed onCollapse={() => undefined} />);
    expect(aside.style.width).toBe('');
  });
});
