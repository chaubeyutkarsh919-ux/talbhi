import React, { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { requestSignedProofUrl } from '../lib/adminAuthClient';
import { isSafeImageUrl, isStorageProofUri } from '../lib/imageUpload';

interface SignedUrlCacheEntry {
  url: string;
  expiresAt: number;
}

const signedUrlCache = new Map<string, SignedUrlCacheEntry>();

interface ProofImageProps {
  src: string | undefined | null;
  orderId: string;
  alt: string;
  className?: string;
}

export const ProofImage: React.FC<ProofImageProps> = ({
  src,
  orderId,
  alt,
  className = '',
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (!src || !isSafeImageUrl(src)) {
      setResolvedUrl('');
      setLoading(false);
      return;
    }

    if (!isStorageProofUri(src)) {
      setResolvedUrl(src);
      setLoading(false);
      return;
    }

    const cacheKey = `${orderId}:${src}`;
    const cached = signedUrlCache.get(cacheKey);
    if (cached && cached.expiresAt - Date.now() > 30_000) {
      setResolvedUrl(cached.url);
      setLoading(false);
      return;
    }

    setLoading(true);
    requestSignedProofUrl(orderId, src)
      .then((res) => {
        if (!active) return;
        signedUrlCache.set(cacheKey, { url: res.signedUrl, expiresAt: res.expiresAt });
        setResolvedUrl(res.signedUrl);
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setResolvedUrl('');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [src, orderId]);

  if (loading) {
    return (
      <div
        className={`flex items-center justify-center bg-stone-100 dark:bg-stone-900 text-xs text-stone-500 dark:text-stone-400 animate-pulse ${className}`}
      >
        <span>Loading secure proof...</span>
      </div>
    );
  }

  if (failed || !resolvedUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-stone-100 dark:bg-stone-900 text-xs text-stone-500 dark:text-stone-400 gap-1 ${className}`}
      >
        <Camera className="w-5 h-5 opacity-60" />
        <span>Proof photograph secured</span>
      </div>
    );
  }

  return <img src={resolvedUrl} alt={alt} className={className} />;
};
