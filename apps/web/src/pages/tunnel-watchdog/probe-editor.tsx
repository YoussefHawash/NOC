import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import type { TunnelProbeInput } from '@noc/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

interface ProbeEditorProps {
  tunnelName: string;
  editing: boolean;
  draft: TunnelProbeInput;
  saving: boolean;
  onDraftChange: (draft: TunnelProbeInput) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
}

export function ProbeEditor({
  tunnelName,
  editing,
  draft,
  saving,
  onDraftChange,
  onSubmit,
  onCancel,
}: ProbeEditorProps) {
  const valid = Boolean(
    draft.name.trim() &&
    draft.target.trim() &&
    (draft.protocol === 'icmp' || (draft.port ?? 0) > 0),
  );

  return (
    <form className="border-t bg-muted/25 px-4 py-4 md:px-5" onSubmit={onSubmit}>
      <div className="mb-4">
        <h3 className="text-sm font-semibold">{editing ? 'Edit probe' : `Add probe to ${tunnelName}`}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Check a host or service behind this firewall from the standalone collector.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1.1fr_1.1fr_0.7fr_0.6fr_auto]">
        <div className="space-y-2">
          <Label htmlFor="probe-name">Name</Label>
          <Input
            id="probe-name"
            value={draft.name}
            maxLength={80}
            required
            autoFocus
            placeholder="UCM voice VLAN"
            onChange={(event) => onDraftChange({ ...draft, name: event.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="probe-target">Target</Label>
          <Input
            id="probe-target"
            value={draft.target}
            required
            placeholder="10.6.0.10"
            aria-describedby="probe-target-help"
            onChange={(event) => onDraftChange({ ...draft, target: event.target.value })}
          />
          <p id="probe-target-help" className="text-xs text-muted-foreground">IP address or resolvable hostname.</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="probe-protocol">Protocol</Label>
          <Select
            value={draft.protocol}
            onValueChange={(protocol: 'icmp' | 'tcp') => onDraftChange({
              ...draft,
              protocol,
              port: protocol === 'icmp' ? null : draft.port,
            })}
          >
            <SelectTrigger id="probe-protocol" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="icmp">ICMP ping</SelectItem>
              <SelectItem value="tcp">TCP port</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {draft.protocol === 'tcp' ? (
          <div className="space-y-2">
            <Label htmlFor="probe-port">Port</Label>
            <Input
              id="probe-port"
              type="number"
              min={1}
              max={65_535}
              required
              placeholder="8089"
              value={draft.port ?? ''}
              onChange={(event) => onDraftChange({
                ...draft,
                port: event.target.value === '' ? null : Number(event.target.value),
              })}
            />
          </div>
        ) : <div />}
        <div className="flex h-9 items-center gap-2 xl:mt-7">
          <Switch
            id="probe-enabled"
            checked={draft.enabled ?? true}
            onCheckedChange={(enabled) => onDraftChange({ ...draft, enabled })}
          />
          <Label htmlFor="probe-enabled">Enabled</Label>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="sm" disabled={saving || !valid}>
          {saving ? <Loader2 className="animate-spin" /> : null}
          {editing ? 'Save probe' : 'Add probe'}
        </Button>
      </div>
    </form>
  );
}
