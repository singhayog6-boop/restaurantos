/**
 * ImageUploadPicker Component
 * Supports:
 * 1. Local file upload (converts to base64 data URL with FileReader)
 * 2. Curated high-resolution preset culinary/ambiance photos
 * 3. Direct web image URL input
 * 4. Instant live preview and remove actions
 */

import React, { useState, useRef, useEffect } from 'react';
import { Upload, Link as LinkIcon, X, Check, Sparkles } from 'lucide-react';
import { PRESET_FOOD_IMAGES, PRESET_BANNER_IMAGES } from '../../lib/mock-data';
import { resolveRestaurantImageUrl } from '../../lib/menu-image-url';
import { api } from '../../lib/api';

interface ImageUploadPickerProps {
  label?: string;
  value?: string;
  currentImageUrl?: string;
  onChange?: (url: string) => void;
  onImageChange?: (url: string) => void;
  presetType?: 'food' | 'banner' | 'all';
  type?: 'BANNER' | 'DISH' | 'FOOD' | 'AVATAR' | 'food' | 'banner' | 'all';
  aspectRatio?: 'square' | 'wide' | 'avatar';
  helpText?: string;
}

export function ImageUploadPicker({
  label = 'Upload Picture',
  value,
  currentImageUrl,
  onChange,
  onImageChange,
  presetType = 'food',
  type,
  aspectRatio = 'square',
  helpText = 'Supports JPG, PNG, WebP up to 8MB, or pick from our curated studio collection.',
}: ImageUploadPickerProps) {
  const [mode, setMode] = useState<'upload' | 'preset' | 'url'>('upload');
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  // Reachability check for a pasted photo link (soft — never blocks the save).
  const [linkCheck, setLinkCheck] = useState<{ state: 'checking' | 'ok' | 'warn'; message: string } | null>(null);
  const [previewBroken, setPreviewBroken] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeValue = value ?? currentImageUrl ?? '';
  useEffect(() => setPreviewBroken(false), [activeValue]);
  const resolvedPresetType =
    presetType || (type === 'BANNER' ? 'banner' : 'food');

  const triggerChange = (url: string) => {
    if (onChange) onChange(url);
    if (onImageChange) onImageChange(url);
  };

  const presets =
    resolvedPresetType === 'banner'
      ? PRESET_BANNER_IMAGES
      : resolvedPresetType === 'all'
      ? [...PRESET_FOOD_IMAGES, ...PRESET_BANNER_IMAGES]
      : PRESET_FOOD_IMAGES;

  const handleFileProcess = (file: File) => {
    if (!file.type.startsWith('image/')) {
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;
      if (result) {
        triggerChange(result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileProcess(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFileProcess(file);
    }
  };

  const handleApplyUrl = () => {
    const ref = urlInput.trim();
    if (!ref) return;
    const isLocalPath = ref.startsWith('/') && !ref.startsWith('//') && !ref.includes('\\');
    let isHttpOrHttps = false;
    if (!isLocalPath) {
      try {
        const parsed = new URL(ref);
        isHttpOrHttps = (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !!parsed.hostname && !parsed.username && !parsed.password;
      } catch {
        isHttpOrHttps = false;
      }
    }
    if (!isLocalPath && !isHttpOrHttps) {
      setUrlError('Enter a complete http:// or https:// image link, for example https://example.com/photo.jpg');
      return;
    }
    setUrlError(null);
    triggerChange(ref);
    setUrlInput('');
  };

  const handleCheckUrl = async () => {
    const ref = urlInput.trim();
    if (!ref) return;
    if (ref.startsWith('/') && !ref.startsWith('//')) {
      setLinkCheck({ state: 'ok', message: 'This is a local file already served by RestaurantOS.' });
      return;
    }
    setLinkCheck({ state: 'checking', message: 'Checking the link…' });
    try {
      const result = await api.checkMenuImageUrl(ref);
      const data = result?.data || result || {};
      setLinkCheck({ state: data.ok ? 'ok' : 'warn', message: data.message || 'The link could not be verified.' });
    } catch (e: any) {
      setLinkCheck({ state: 'warn', message: e?.message || 'The link could not be checked right now.' });
    }
  };

  return (
    <div className="space-y-2">
      {label && <label className="block text-xs font-semibold text-neutral-800">{label}</label>}

      {/* Mode Switcher Tabs */}
      <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg text-xs font-medium max-w-sm">
        <button
          type="button"
          onClick={() => setMode('upload')}
          className={`flex-1 py-1 px-2.5 rounded-md flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            mode === 'upload' ? 'bg-white text-neutral-900 shadow-xs font-semibold' : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Upload File</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('preset')}
          className={`flex-1 py-1 px-2.5 rounded-md flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            mode === 'preset' ? 'bg-white text-neutral-900 shadow-xs font-semibold' : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-600" />
          <span>Studio Presets</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('url')}
          className={`flex-1 py-1 px-2.5 rounded-md flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            mode === 'url' ? 'bg-white text-neutral-900 shadow-xs font-semibold' : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          <LinkIcon className="w-3.5 h-3.5" />
          <span>Image Link</span>
        </button>
      </div>

      {/* Current Preview Banner / Card if activeValue exists */}
      {activeValue && (
        <div className="relative rounded-xl overflow-hidden border border-neutral-200 bg-neutral-50 p-2 flex items-center gap-3">
          <div
            className={`overflow-hidden rounded-lg bg-neutral-200 border border-neutral-200 shrink-0 ${
              aspectRatio === 'wide'
                ? 'w-28 h-16 object-cover'
                : aspectRatio === 'avatar'
                ? 'w-14 h-14 rounded-full'
                : 'w-16 h-16'
            }`}
          >
            <img
              src={resolveRestaurantImageUrl(activeValue)}
              alt="Selected preview"
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
              onError={() => setPreviewBroken(true)}
            />
          </div>
          <div className="flex-1 min-w-0">
            {previewBroken ? (
              <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block">
                Preview could not load
              </span>
            ) : (
              <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 inline-block">
                Picture Attached
              </span>
            )}
            {previewBroken && (
              <p className="text-[11px] text-amber-700 mt-1">
                The link is still saved - click "Save & Publish" to apply it. If it still does not appear on the menu, download the image and use "Upload File" (some sites block external use).
              </p>
            )}
            <p className="text-[11px] text-neutral-500 font-mono truncate mt-1">
              {activeValue.startsWith('data:') ? 'Local Image File (Ready)' : activeValue}
            </p>
          </div>
          <button
            type="button"
            onClick={() => triggerChange('')}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            title="Remove Picture"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mode 1: File Upload */}
      {mode === 'upload' && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
            isDragging
              ? 'border-emerald-600 bg-emerald-50/50'
              : 'border-neutral-300 hover:border-emerald-700 bg-neutral-50/60 hover:bg-neutral-50'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileInputChange}
            className="hidden"
          />
          <div className="flex flex-col items-center justify-center space-y-1.5">
            <div className="w-9 h-9 rounded-full bg-emerald-50 text-emerald-800 flex items-center justify-center">
              <Upload className="w-4 h-4" />
            </div>
            <div className="text-xs">
              <span className="font-semibold text-emerald-800 hover:underline">Click to upload</span>
              <span className="text-neutral-500"> or drag and drop image</span>
            </div>
            <p className="text-[11px] text-neutral-400">PNG, JPG, WebP up to 8MB</p>
          </div>
        </div>
      )}

      {/* Mode 2: Studio Presets */}
      {mode === 'preset' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {presets.map((preset, idx) => {
            const isSelected = activeValue === preset.url;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => triggerChange(preset.url)}
                className={`relative rounded-xl overflow-hidden border text-left group transition-[border-color,box-shadow] cursor-pointer ${
                  isSelected
                    ? 'border-emerald-700 ring-2 ring-emerald-600 shadow-sm'
                    : 'border-neutral-200 hover:border-neutral-400'
                }`}
              >
                <div className="aspect-4/3 w-full overflow-hidden bg-neutral-100">
                  <img
                    src={preset.url}
                    alt={preset.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div className="p-2 bg-white">
                  <p className="text-[11px] font-semibold text-neutral-900 truncate">{preset.name}</p>
                  <p className="text-[10px] text-neutral-400 truncate">{preset.category}</p>
                </div>
                {isSelected && (
                  <div className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-800 text-white flex items-center justify-center shadow-xs">
                    <Check className="w-3 h-3" />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Mode 3: Image URL */}
      {mode === 'url' && (
        <div className="flex gap-2">
          <input
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={urlInput}
            onChange={(e) => { setUrlInput(e.target.value); setUrlError(null); setLinkCheck(null); }}
            placeholder="https://…  or  /restaurantos/menu/photo.jpg"
            className="flex-1 px-3 py-2 text-xs bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 font-mono"
          />
          <button
            type="button"
            onClick={() => void handleCheckUrl()}
            disabled={!urlInput.trim() || linkCheck?.state === 'checking'}
            className="px-3 py-2 text-xs font-semibold text-neutral-700 bg-white border border-neutral-300 hover:bg-neutral-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            {linkCheck?.state === 'checking' ? 'Checking…' : 'Check link'}
          </button>
          <button
            type="button"
            onClick={handleApplyUrl}
            disabled={!urlInput.trim()}
            className="px-4 py-2 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            Apply
          </button>
        </div>
      )}

      {mode === 'url' && linkCheck && (
        <p
          className={`text-[11px] ${linkCheck.state === 'ok' ? 'text-emerald-700' : linkCheck.state === 'warn' ? 'text-amber-700' : 'text-neutral-500'}`}
        >
          {linkCheck.state === 'ok' ? '✓ ' : linkCheck.state === 'warn' ? '⚠ ' : ''}
          {linkCheck.message}
          {linkCheck.state === 'warn' && ' You can still apply it — guests will see a placeholder photo instead.'}
        </p>
      )}

      {mode === 'url' && urlError && (
        <p className="text-[11px] text-rose-600">{urlError}</p>
      )}

      {mode === 'url' && (
        <p className="text-[10px] text-neutral-400">
          Paste any <code>https://</code> image link, or a local file path starting with <code>/</code> (for example{' '}
          <code>/restaurantos/menu/photo.jpg</code>).
        </p>
      )}

      {helpText && <p className="text-[10px] text-neutral-400">{helpText}</p>}
    </div>
  );
}
