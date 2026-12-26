'use client';

import { useRef, useState } from 'react';
import { Button, Card, cn } from '@finance/ui';
import { ImagePlus, RotateCcw } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../../hooks/use-store';
import {
  AVATAR_COLORS,
  AVATAR_ICONS,
  resetAvatar,
  selectAvatar,
  setAvatar,
  type AvatarColor,
} from '../../store/assistant-avatar-slice';
import {
  AVATAR_ICON_COMPONENTS,
  AVATAR_ICON_LABELS,
  AvatarView,
} from '../ai/assistant-avatar';
import { useAvatarPersistence } from '../ai/use-avatar-persistence';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const TARGET_SIZE = 128;

/** Recorta ao quadrado central e reduz para 128px (JPEG) — cabe folgado no localStorage. */
async function imageFileToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = TARGET_SIZE;
  canvas.height = TARGET_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas indisponível');
  ctx.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    TARGET_SIZE,
    TARGET_SIZE,
  );
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

export function AssistantAvatarSettings() {
  useAvatarPersistence();
  const dispatch = useAppDispatch();
  const avatar = useAppSelector(selectAvatar);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Escolha um arquivo de imagem.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('A imagem deve ter no máximo 5 MB.');
      return;
    }
    try {
      dispatch(setAvatar({ image: await imageFileToDataUrl(file) }));
    } catch {
      setError('Não foi possível processar essa imagem.');
    }
  }

  return (
    <Card className="flex flex-col gap-5 p-6">
      <div className="flex items-start gap-4">
        <AvatarView avatar={avatar} className="h-14 w-14" />
        <div>
          <p className="text-text text-sm font-semibold">Avatar do assistente</p>
          <p className="text-text-muted text-sm">
            Personalize como o assistente aparece no chat. A escolha fica salva neste navegador.
          </p>
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-text-muted mb-1 text-xs font-medium">Ícone</legend>
        <div className="flex flex-wrap gap-2">
          {AVATAR_ICONS.map((icon) => {
            const Icon = AVATAR_ICON_COMPONENTS[icon];
            const selected = !avatar.image && avatar.icon === icon;
            return (
              <button
                key={icon}
                type="button"
                aria-label={AVATAR_ICON_LABELS[icon]}
                aria-pressed={selected}
                onClick={() => dispatch(setAvatar({ icon, image: null }))}
                className={cn(
                  'border-border text-text-muted hover:bg-surface-2 focus-visible:ring-focus-ring flex h-10 w-10 items-center justify-center rounded-xl border transition-colors focus-visible:ring-2 focus-visible:outline-none',
                  selected && 'border-primary text-primary bg-primary/10',
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-text-muted mb-1 text-xs font-medium">Cor</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(AVATAR_COLORS) as AvatarColor[]).map((color) => {
            const hex = AVATAR_COLORS[color];
            const selected = !avatar.image && avatar.color === color;
            return (
              <button
                key={color}
                type="button"
                aria-label={color === 'primary' ? 'Cor do tema' : `Cor ${color}`}
                aria-pressed={selected}
                onClick={() => dispatch(setAvatar({ color, image: null }))}
                style={hex ? { backgroundColor: hex } : undefined}
                className={cn(
                  'focus-visible:ring-focus-ring h-7 w-7 rounded-full ring-offset-2 transition focus-visible:ring-2 focus-visible:outline-none',
                  hex ? '' : 'bg-primary',
                  selected ? 'ring-text ring-2' : 'hover:scale-110',
                )}
              />
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="sr-only"
          aria-label="Enviar imagem do avatar"
          onChange={(e) => void handleFile(e)}
        />
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>
          <ImagePlus aria-hidden="true" />
          Usar uma imagem
        </Button>
        <Button variant="ghost" onClick={() => dispatch(resetAvatar())}>
          <RotateCcw aria-hidden="true" />
          Restaurar padrão
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
