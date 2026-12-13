import React from 'react';
import { CircleArrowUp, Download, Pin, RefreshCw } from 'lucide-react';
import { getMessages } from '../lib/i18n';
import type { DocTab, Language, UpdateInfo, UpdateProgress } from '../types';

interface StatusBarProps {
  language: Language;
  availableUpdate: UpdateInfo | null;
  updateProgress?: UpdateProgress | null;
  onDownloadUpdate?: () => void;
  onInstallUpdate?: () => void;
  pinnedCount?: number;
  pinWindowVisible?: boolean;
  onShowPinWindow?: () => void;
  tab: DocTab;
  isDirty: boolean;
  watching: boolean;
  wordCount: number;
  charCount: number;
  readingMinutes: number;
  onRevealPath: (filePath: string) => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  language,
  availableUpdate,
  updateProgress = null,
  onDownloadUpdate,
  onInstallUpdate,
  pinnedCount = 0,
  pinWindowVisible = false,
  onShowPinWindow,
  tab,
  isDirty,
  watching,
  wordCount,
  readingMinutes,
  onRevealPath,
}) => {
  const msg = getMessages(language);

  const renderUpdateControl = () => {
    if (!availableUpdate) return null;

    if (!availableUpdate.canInstallInApp) {
      return (
        <a
          className="status-update"
          href={availableUpdate.releaseUrl}
          target="_blank"
          rel="noreferrer"
        >
          <CircleArrowUp size={12} aria-hidden="true" />
          <span>{msg.status.updateAvailable(availableUpdate.version)}</span>
        </a>
      );
    }

    if (updateProgress?.phase === 'downloading') {
      return (
        <span className="status-update status-update-progress" aria-live="polite">
          <Download size={12} aria-hidden="true" />
          <span>{msg.status.updateDownloading(updateProgress.percent ?? 0)}</span>
        </span>
      );
    }

    if (updateProgress?.phase === 'verifying') {
      return (
        <span className="status-update status-update-progress" aria-live="polite">
          <RefreshCw size={11.5} className="spin-icon" aria-hidden="true" />
          <span>{msg.status.updateVerifying}</span>
        </span>
      );
    }

    if (updateProgress?.phase === 'ready') {
      return (
        <button
          type="button"
          className="status-update status-update-ready"
          onClick={onInstallUpdate}
        >
          <CircleArrowUp size={12} aria-hidden="true" />
          <span>{msg.status.updateRestartInstall(availableUpdate.version)}</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        className="status-update"
        onClick={onDownloadUpdate}
      >
        <CircleArrowUp size={12} aria-hidden="true" />
        <span>{msg.status.updateAvailable(availableUpdate.version)}</span>
      </button>
    );
  };

  return (
    <footer className="quiet-footer">
      <div className="status-group">
        {tab.filePath ? (
          <span
            className="status-path"
            title={msg.status.revealTooltip(tab.filePath)}
            onClick={() => onRevealPath(tab.filePath!)}
          >
            {watching && <span className="status-dot-live" title={msg.status.liveWatchTooltip} />}
            {tab.filePath}
          </span>
        ) : (
          <span>{tab.isWelcome ? msg.status.sampleDoc : msg.status.draft}</span>
        )}
        {isDirty && <span style={{ color: 'var(--accent)' }}>{msg.common.unsaved}</span>}
      </div>

      <div className="status-group">
        <span>{msg.status.wordCount(wordCount)}</span>
        <span>·</span>
        <span>{msg.status.readingTime(readingMinutes)}</span>
        {pinnedCount > 0 && !pinWindowVisible && onShowPinWindow && (
          <button
            type="button"
            className="status-pin-btn"
            data-action="show-pin-window"
            onClick={onShowPinWindow}
            title={msg.status.pinnedExcerptsTitle}
          >
            <Pin size={11.5} strokeWidth={1.75} aria-hidden="true" />
            <span>{msg.status.pinnedExcerpts(pinnedCount)}</span>
          </button>
        )}
        {renderUpdateControl()}
      </div>
    </footer>
  );
};
