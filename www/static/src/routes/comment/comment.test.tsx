import { fireEvent, render, screen, within } from '@testing-library/react';
import { of } from 'rxjs';
import { afterEach, expect, it, vi } from 'vitest';
import { http } from '../../utils/http';
import Comment from './comment';

vi.mock('../../utils/http', () => ({ http: { get: vi.fn() } }));
vi.mock('../../components/breadcrumb', () => ({ default: () => null }));

afterEach(() => {
    vi.unstubAllGlobals();
});

function renderComment(comment: string, comment_html?: string) {
    vi.stubGlobal('SysConfig', { userInfo: { type: 1 } });
    vi.stubGlobal('ResizeObserver', class {
        observe() {}
        unobserve() {}
        disconnect() {}
    });
    const row = { id: 1, status: 'waiting', comment, comment_html };
    vi.mocked(http.get).mockReturnValue(
        of({ errno: 0, errmsg: '', data: { total: 1, data: [row] } }),
    );
    render(<Comment />);
}

it('renders the server preview and keeps the original comment for editing', async () => {
    const emoji = '<img class="wl-emoji" src="/smile.png" alt="微笑">';
    const source = `**你好** ${emoji}`;
    renderComment(source, `<p><strong>你好</strong> ${emoji}</p>`);

    expect(screen.getByText('你好', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '微笑' })).toHaveClass('wl-emoji');

    fireEvent.click(screen.getByRole('button', { name: /编\s*辑/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('textbox')).toHaveValue(source);
});

it('shows the original comment as text when the preview is missing', () => {
    const source = '<strong>原文</strong>';
    renderComment(source);

    expect(screen.getByText(source)).toBeInTheDocument();
});
