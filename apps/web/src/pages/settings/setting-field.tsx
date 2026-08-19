import { Lock } from 'lucide-react';
import type { SecretPlaceholder, SettingField, SettingValue } from '@noc/shared';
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
