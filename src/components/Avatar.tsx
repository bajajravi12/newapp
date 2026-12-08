import { useState } from 'react';
import { Bookmark, Users } from 'lucide-react';

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  kind?: 'direct' | 'group' | 'saved';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-14 w-14 text-base',
  xl: 'h-20 w-20 text-xl',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ name, src, size = 'md', isOnline = false, kind = 'direct' }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${SIZE_CLASSES[size]}`}>
      {kind === 'saved' ? (
        <div className="flex h-full w-full items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
          <Bookmark className="h-4 w-4" />
        </div>
      ) : src && !imgFailed ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full rounded-full object-cover border border-slate-200/80 dark:border-slate-700/80"
        />
      ) : kind === 'group' ? (
        <div className="flex h-full w-full items-center justify-center rounded-full bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700">
          <Users className="h-4 w-4" />
        </div>
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-full bg-slate-100 font-display font-semibold text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700">
          {getInitials(name)}
        </div>
      )}

      {isOnline && kind === 'direct' && (
        <span
          aria-label="Online"
          className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-600 ring-2 ring-white dark:ring-slate-900"
        />
      )}
    </div>
  );
}
