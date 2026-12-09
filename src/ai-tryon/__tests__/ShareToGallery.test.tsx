// FILE LOCATION: src/ai-tryon/__tests__/ShareToGallery.test.tsx
// DESCRIPTION: Sharing a try-on to the public gallery needs explicit consent,
//   and sends only the job id, the caption and consent: true.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const share = vi.fn();
vi.mock('../../slices/tryOnGalleryApiSlice', () => ({
  useShareToGalleryMutation: () => [share, { isLoading: false }],
}));

import ShareToGallery from '../ShareToGallery';

const renderIt = () => render(<MemoryRouter><ShareToGallery jobId="job-123" /></MemoryRouter>);

describe('ShareToGallery', () => {
  beforeEach(() => {
    share.mockReset();
    share.mockReturnValue({ unwrap: () => Promise.resolve({ id: 1 }) });
  });

  it('cannot share until the customer ticks consent', () => {
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: /share to the gallery/i }));
    const submit = screen.getByRole('button', { name: /^share$/i });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(share).not.toHaveBeenCalled();
  });

  it('sends the job, caption and consent, then explains the review step', async () => {
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: /share to the gallery/i }));
    fireEvent.change(screen.getByLabelText(/caption/i), { target: { value: '  For the wedding  ' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ jobId: 'job-123', caption: 'For the wedding', consent: true }));
    expect(await screen.findByRole('status')).toHaveTextContent(/review/i);
  });

  it('shows the server message when sharing fails', async () => {
    share.mockReturnValue({ unwrap: () => Promise.reject({ data: { message: 'This try-on has expired.' } }) });
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: /share to the gallery/i }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This try-on has expired.');
  });
});
