import type { FunctionComponent } from 'preact';

interface IconProps {
  className?: string;
}

export const HistoryIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" aria-hidden="true" className={className}>
    <line x1="4.5" y1="7" x2="19.5" y2="7" />
    <line x1="4.5" y1="12" x2="19.5" y2="12" />
    <line x1="4.5" y1="17" x2="14.5" y2="17" />
  </svg>
);

export const PrevIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" className={className}>
    <rect x="5.5" y="5.5" width="1.6" height="13" rx="0.5" />
    <polygon points="18,5.5 9.5,12 18,18.5" />
  </svg>
);

export const PlayIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polygon points="7.5,4.5 18.5,12 7.5,19.5" />
  </svg>
);

export const PauseIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <rect x="6.5" y="5" width="3.5" height="14" rx="1.2" />
    <rect x="14" y="5" width="3.5" height="14" rx="1.2" />
  </svg>
);

export const NextIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" className={className}>
    <polygon points="6,5.5 14.5,12 6,18.5" />
    <rect x="17" y="5.5" width="1.6" height="13" rx="0.5" />
  </svg>
);

export const SpeakerIcon: FunctionComponent<{ muted: boolean; volume: number; className?: string }> = ({
  muted,
  volume,
  className = 'size-4.5',
}) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polygon points="3.5,9.5 7.5,9.5 12.5,5.5 12.5,18.5 7.5,14.5 3.5,14.5" />
    {muted || volume <= 0.01 ? (
      <>
        <line x1="16.5" y1="9" x2="21.5" y2="15" />
        <line x1="21.5" y1="9" x2="16.5" y2="15" />
      </>
    ) : (
      <>
        <path d="M15.5 8.8a4.5 4.5 0 0 1 0 6.4" />
        {volume > 0.45 && <path d="M18.2 6.2a8.2 8.2 0 0 1 0 11.6" />}
      </>
    )}
  </svg>
);

export const CompressorIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true" className={className}>
    <line x1="4" y1="5.5" x2="20" y2="5.5" strokeWidth="1.8" />
    <line x1="5.5" y1="9.5" x2="5.5" y2="18.5" strokeWidth="2.1" />
    <line x1="9.5" y1="8.5" x2="9.5" y2="18.5" strokeWidth="2.1" />
    <line x1="13.5" y1="9" x2="13.5" y2="18.5" strokeWidth="2.1" />
    <line x1="17.5" y1="10.5" x2="17.5" y2="18.5" strokeWidth="2.1" />
  </svg>
);

export const LoopIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="4,11 4,8 6.5,6.5 19,6.5" />
    <polyline points="16.5,4 19.5,6.5 16.5,9" />
    <polyline points="20,13 20,16 17.5,17.5 5,17.5" />
    <polyline points="7.5,15 4.5,17.5 7.5,20" />
  </svg>
);

export const FolderOpenIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="3.5,18.5 3.5,6.5 9.5,6.5 11.5,8.5 19.5,8.5 19.5,11" />
    <polygon points="3.5,18.5 6.2,11.5 21,11.5 18.5,18.5" />
  </svg>
);

export const FullscreenIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="4.5,9 4.5,4.5 9,4.5" />
    <polyline points="15,4.5 19.5,4.5 19.5,9" />
    <polyline points="19.5,15 19.5,19.5 15,19.5" />
    <polyline points="9,19.5 4.5,19.5 4.5,15" />
  </svg>
);

export const ExitFullscreenIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="4.5,9 9,9 9,4.5" />
    <polyline points="15,4.5 15,9 19.5,9" />
    <polyline points="19.5,15 15,15 15,19.5" />
    <polyline points="9,19.5 9,15 4.5,15" />
  </svg>
);

export const ConvertIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M4 7h12" />
    <polyline points="13,4 16,7 13,10" />
    <path d="M20 17H8" />
    <polyline points="11,14 8,17 11,20" />
  </svg>
);

export const ChevronRightIcon: FunctionComponent<IconProps> = ({ className = 'size-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="9,6 15,12 9,18" />
  </svg>
);

export const ChevronDownIcon: FunctionComponent<IconProps> = ({ className = 'size-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="6,9 12,15 18,9" />
  </svg>
);

export const TrashIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="4,7 20,7" />
    <path d="M9 7V4.8c0-.44.36-.8.8-.8h4.4c.44 0 .8.36.8.8V7" />
    <path d="M6.5 7l1 12.2c.04.45.42.8.88.8h7.24c.46 0 .84-.35.88-.8l1-12.2" />
  </svg>
);

export const CloseIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true" className={className}>
    <line x1="6" y1="6" x2="18" y2="18" />
    <line x1="18" y1="6" x2="6" y2="18" />
  </svg>
);

export const SearchIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <circle cx="11" cy="11" r="6.5" />
    <line x1="16" y1="16" x2="20" y2="20" />
  </svg>
);

export const CheckIcon: FunctionComponent<IconProps> = ({ className = 'size-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="5,13 10,18 19,7" />
  </svg>
);

export const MoreVerticalIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <circle cx="12" cy="5.5" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="12" cy="18.5" r="1.6" />
  </svg>
);

export const MusicNoteIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M9 18V6l11-2v12" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </svg>
);

export const FilmIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <line x1="7" y1="5" x2="7" y2="19" />
    <line x1="17" y1="5" x2="17" y2="19" />
  </svg>
);

export const ImageIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <polyline points="21,15.5 16,10.5 6,19.5" />
  </svg>
);

export const RefreshIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
    <polyline points="4,4 4,8 8,8" />
    <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
    <polyline points="20,20 20,16 16,16" />
  </svg>
);

export const DownloadIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M12 4v11" />
    <polyline points="7.5,11 12,15.5 16.5,11" />
    <path d="M5 19h14" />
  </svg>
);

export const GlobeIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3a14 14 0 0 1 0 18" />
    <path d="M12 3a14 14 0 0 0 0 18" />
  </svg>
);

export const SettingsIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const LoopOneIcon: FunctionComponent<IconProps> = ({ className = 'size-4.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="4,11 4,8 6.5,6.5 19,6.5" />
    <polyline points="16.5,4 19.5,6.5 16.5,9" />
    <polyline points="20,13 20,16 17.5,17.5 5,17.5" />
    <polyline points="7.5,15 4.5,17.5 7.5,20" />
    <path d="M11 10.6l1.3-.9v4.6" strokeWidth="1.7" />
  </svg>
);

export const ShuffleIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <polyline points="16,3 21,3 21,8" />
    <line x1="4" y1="20" x2="21" y2="3" />
    <polyline points="21,16 21,21 16,21" />
    <line x1="15" y1="15" x2="21" y2="21" />
    <line x1="4" y1="4" x2="9" y2="9" />
  </svg>
);

export const QueueIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <line x1="4" y1="6.5" x2="20" y2="6.5" />
    <line x1="4" y1="12" x2="14" y2="12" />
    <line x1="4" y1="17.5" x2="14" y2="17.5" />
    <polygon points="17,12 21,14.75 17,17.5" fill="currentColor" stroke="none" />
  </svg>
);

export const KeyboardIcon: FunctionComponent<IconProps> = ({ className = 'size-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <rect x="2.5" y="6" width="19" height="12" rx="2" />
    <line x1="6.5" y1="10" x2="6.5" y2="10.01" strokeWidth="2.1" />
    <line x1="10" y1="10" x2="10" y2="10.01" strokeWidth="2.1" />
    <line x1="14" y1="10" x2="14" y2="10.01" strokeWidth="2.1" />
    <line x1="17.5" y1="10" x2="17.5" y2="10.01" strokeWidth="2.1" />
    <line x1="7.5" y1="14" x2="16.5" y2="14" />
  </svg>
);
