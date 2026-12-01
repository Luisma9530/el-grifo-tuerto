import { describe, it, expect, beforeEach, vi } from 'vitest';

const upload = vi.fn();
vi.mock('./cloudAccount', () => ({
  getCloudState: () => ({ status: 'signed-in' }),
  signedInClient: async () => ({ fake: true })
}));
vi.mock('./cloudSaves', async (importOriginal) => ({
  ...(await importOriginal()),
  uploadCampaign: (...args) => upload(...args)
}));

const { scheduleCloudSync, flushCloudSync, hasAutoSyncConflict, clearAutoSyncConflict } = await import('./autoSync');
const { setCloudLink, getCloudLink } = await import('./cloudSaves');

const campaign = id => ({ id, title: id, world: { name: 'W' }, messages: [] });

describe('automatic cloud upload', () => {
  beforeEach(() => {
    localStorage.clear();
    upload.mockReset();
    clearAutoSyncConflict('a');
  });

  it('leaves alone campaigns that were never uploaded', async () => {
    scheduleCloudSync(campaign('a'));
    await flushCloudSync();
    expect(upload).not.toHaveBeenCalled();
  });

  it('uploads a synced campaign only over the copy it synced, and remembers the new one', async () => {
    setCloudLink('a', 'h0');
    upload.mockResolvedValue({ hash: 'h1', conflict: false });
    scheduleCloudSync(campaign('a'));
    scheduleCloudSync({ ...campaign('a'), title: 'later' });
    await flushCloudSync();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][1].title).toBe('later');
    expect(upload.mock.calls[0][2]).toEqual({ expectedHash: 'h0' });
    expect(getCloudLink('a')).toEqual({ hash: 'h1' });
  });

  it('stops when the cloud copy changed on another device', async () => {
    setCloudLink('a', 'h0');
    upload.mockResolvedValue({ hash: 'h1', conflict: true });
    scheduleCloudSync(campaign('a'));
    await flushCloudSync();
    expect(hasAutoSyncConflict('a')).toBe(true);
    expect(getCloudLink('a')).toEqual({ hash: 'h0' });

    upload.mockClear();
    scheduleCloudSync(campaign('a'));
    await flushCloudSync();
    expect(upload).not.toHaveBeenCalled();
  });
});
