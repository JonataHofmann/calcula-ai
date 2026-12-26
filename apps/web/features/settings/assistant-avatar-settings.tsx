'use client';

import { useRef, useState } from 'react';
import { Button, Card, Select, type SelectOption } from '@finance/ui';
import { Dices, ImagePlus, RotateCcw } from 'lucide-react';
import { generateRandomConfig, type AvatarConfig } from 'pinecone-avatars';
import { useAppDispatch, useAppSelector } from '../../hooks/use-store';
import { resetAvatar, selectAvatar, setAvatar } from '../../store/assistant-avatar-slice';
import { AvatarView } from '../ai/assistant-avatar';
import { useAvatarPersistence } from '../ai/use-avatar-persistence';
import { BACKGROUND_LABELS, EXPRESSION_LABELS, HAIR_LABELS, TSHIRT_LABELS } from './avatar-options';

const toOptions = (labels: Record<string, string>): SelectOption[] =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

const FIELDS: { key: keyof AvatarConfig; label: string; options: SelectOption[] }[] = [
  { key: 'expression', label: 'Expressão', options: toOptions(EXPRESSION_LABELS) },
  { key: 'hair', label: 'Cabelo', options: toOptions(HAIR_LABELS) },
  { key: 'tshirt', label: 'Camiseta', options: toOptions(TSHIRT_LABELS) },
  { key: 'background', label: 'Fundo', options: toOptions(BACKGROUND_LABELS) },
];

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
        <AvatarView avatar={avatar} size={56} />
        <div>
          <p className="text-text text-sm font-semibold">Avatar do assistente</p>
          <p className="text-text-muted text-sm">
            Escolha expressão, cabelo, camiseta e fundo do personagem, sorteie um visual ou use uma
            imagem sua. A escolha fica salva neste navegador.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {FIELDS.map(({ key, label, options }) => (
          <Select
            key={key}
            label={label}
            options={options}
            value={avatar.config[key]}
            onChange={(event) =>
              dispatch(
                setAvatar({
                  config: { ...avatar.config, [key]: event.target.value } as AvatarConfig,
                  image: null,
                }),
              )
            }
          />
        ))}
      </div>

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
        <Button
          variant="secondary"
          onClick={() => dispatch(setAvatar({ config: generateRandomConfig(), image: null }))}
        >
          <Dices aria-hidden="true" />
          Aleatório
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
