import { useRef, useState, type ChangeEvent } from 'react';
import { ImagePlus, Lock, Trash2 } from 'lucide-react';
import type { SecretPlaceholder, SettingField, SettingValue } from '@noc/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';

export function isSecretPlaceholder(value: unknown): value is SecretPlaceholder {
  return typeof value === 'object' && value !== null && '__secret' in value;
}

function ImageSettingControl({
  id,
  field,
  value,
  locked,
  describedBy,
  onChange,
}: {
  id: string;
  field: SettingField;
  value: SettingValue | SecretPlaceholder;
  locked: boolean;
  describedBy?: string;
  onChange: (next: SettingValue) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const preview = typeof value === 'string' && value.startsWith('data:image/') ? value : null;
  const maxBytes = field.maxBytes ?? 256 * 1024;
  const errorId = `${id}-upload-error`;

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setLocalError(null);

    if (field.accept && !field.accept.includes(file.type)) {
      setLocalError('Choose a PNG, JPEG or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > maxBytes) {
      setLocalError(`Choose an image smaller than ${Math.round(maxBytes / 1024)} KB.`);
      event.target.value = '';
      return;
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read image'));
      reader.onerror = () => reject(reader.error ?? new Error('Could not read image'));
      reader.readAsDataURL(file);
    }).catch(() => null);

    if (!dataUrl) {
      setLocalError('The image could not be read. Choose another file.');
    } else {
      onChange(dataUrl);
    }
    event.target.value = '';
  }

  const inputDescribedBy = [describedBy, localError ? errorId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-center">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
        {preview ? (
          <img src={preview} alt="Organization logo preview" className="size-full object-contain p-1.5" />
        ) : (
          <ImagePlus className="size-5 text-muted-foreground" aria-hidden="true" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <input
          ref={input}
          id={id}
          type="file"
          accept={field.accept?.join(',')}
          disabled={locked}
          className="sr-only"
          aria-describedby={inputDescribedBy}
          onChange={(event) => void choose(event)}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => input.current?.click()}>
            <ImagePlus />
            {preview ? 'Replace logo' : 'Choose logo'}
          </Button>
          {preview ? (
            <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => onChange(null)}>
              <Trash2 />
              Remove
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">PNG, JPEG or WebP · up to {Math.round(maxBytes / 1024)} KB</p>
        {localError ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {localError}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Renders one setting from its manifest declaration. Every field type in
 * `SettingFieldType` must be handled here — that is the whole contract that
 * lets a new feature get a working settings UI for free.
 */
export function SettingFieldControl({
  field,
  value,
  locked,
  error,
  onChange,
}: {
  field: SettingField;
  value: SettingValue | SecretPlaceholder;
  locked: boolean;
  error?: string;
  onChange: (next: SettingValue) => void;
}) {
  const id = `setting-${field.key}`;
  const describedBy = field.description || error ? `${id}-hint` : undefined;

  const control = (() => {
    switch (field.type) {
      case 'boolean':
        return (
          <Switch
            id={id}
            checked={value === true}
            disabled={locked}
            onCheckedChange={(checked) => onChange(checked)}
            aria-describedby={describedBy}
          />
        );

      case 'select':
        return (
          <Select
            value={typeof value === 'string' ? value : ''}
            disabled={locked}
            onValueChange={onChange}
          >
            <SelectTrigger id={id} className="w-full" aria-describedby={describedBy}>
              <SelectValue placeholder="Choose…" />
            </SelectTrigger>
            <SelectContent>
              {field.options?.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );

      case 'secret': {
        const isSet = isSecretPlaceholder(value) ? value.isSet : false;
        return (
          <div className="space-y-1.5">
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              disabled={locked}
              // A stored secret is never sent back, so the field starts empty.
              placeholder={isSet ? '•••••••••••• (stored)' : 'Not set'}
              value={typeof value === 'string' ? value : ''}
              onChange={(e) => onChange(e.target.value)}
              aria-describedby={describedBy}
            />
            {isSet && !locked ? (
              <p className="text-xs text-muted-foreground">
                A value is stored. Type a new one to replace it; leave blank to keep it.
              </p>
            ) : null}
          </div>
        );
      }

      case 'image':
        return (
          <ImageSettingControl
            id={id}
            field={field}
            value={value}
            locked={locked}
            describedBy={describedBy}
            onChange={onChange}
          />
        );

      case 'number':
      case 'duration':
        return (
          <div className="flex items-center gap-2">
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              className="max-w-40"
              min={field.min}
              max={field.max}
              disabled={locked}
              value={value === null || value === undefined ? '' : String(value)}
              onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
              aria-describedby={describedBy}
            />
            {field.type === 'duration' ? (
              <span className="text-sm text-muted-foreground">seconds</span>
            ) : null}
          </div>
        );

      case 'textarea':
        return (
          <Textarea
            id={id}
            rows={4}
            disabled={locked}
            placeholder={field.placeholder}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
            aria-describedby={describedBy}
          />
        );

      default:
        return (
          <Input
            id={id}
            type={field.type === 'url' ? 'url' : 'text'}
            disabled={locked}
            placeholder={field.placeholder}
            value={value === null || value === undefined ? '' : String(value)}
            onChange={(e) => onChange(e.target.value)}
            aria-describedby={describedBy}
          />
        );
    }
  })();

  const inline = field.type === 'boolean';

  return (
    <div
      className={
        inline
          ? 'flex items-start justify-between gap-6 rounded-lg border p-3'
          : 'grid gap-2 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] md:items-start md:gap-6'
      }
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Label htmlFor={id} className="text-sm font-medium">
            {field.label}
          </Label>
          {field.required ? <span className="text-xs text-muted-foreground">required</span> : null}
          {locked ? (
            <Badge variant="outline" className="gap-1 text-[10px]">
              <Lock className="size-3" />
              {field.envVar ?? 'env'}
            </Badge>
          ) : null}
        </div>
        {field.description || error ? (
          <p
            id={describedBy}
            className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
          >
            {error ?? field.description}
          </p>
        ) : null}
      </div>

      <div className={inline ? 'pt-0.5' : ''}>{control}</div>
    </div>
  );
}
