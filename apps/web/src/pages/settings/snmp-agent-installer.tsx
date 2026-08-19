import { useState } from 'react';
import { CheckCircle2, Download, Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { FeatureState } from '@noc/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { isSecretPlaceholder } from './setting-field';

export function SnmpAgentInstaller({
  state,
  canEdit,
  settingsDirty,
}: {
  state: FeatureState | undefined;
  canEdit: boolean;
  settingsDirty: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const community = state?.values.localAgentCommunity;
  const hasCommunity = isSecretPlaceholder(community) && community.isSet;
  const installAllowed = state?.values.allowLocalAgentInstall === true;

  const blockedReason = !canEdit
    ? 'Only administrators can install the agent.'
    : settingsDirty
      ? 'Save or discard pending setting changes before installing.'
      : !hasCommunity
        ? 'Set and save an agent community string first.'
        : !installAllowed
          ? 'Enable and save server-side agent installation first.'
          : null;

  async function install() {
    setInstalling(true);
    setResult(null);
    try {
      const response = await api.installLocalSnmpAgent();
      setResult(response.message);
      setConfirming(false);
      toast.success('Ubuntu SNMP agent installed');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not install the Ubuntu agent');
    } finally {
      setInstalling(false);
    }
  }

  return (
    <section className="space-y-4 border-t pt-6" aria-labelledby="snmp-agent-install-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl space-y-1">
          <h4 id="snmp-agent-install-title" className="text-sm font-medium">Install on this Ubuntu server</h4>
          <p className="text-sm text-muted-foreground">
            Installs the read-only <code>snmpd</code> service and applies the saved address, source,
            location, contact, and community settings. The existing config is backed up first.
          </p>
          {blockedReason ? <p className="text-xs text-muted-foreground">{blockedReason}</p> : null}
        </div>

        {!confirming ? (
          <Button variant="outline" disabled={Boolean(blockedReason)} onClick={() => setConfirming(true)}>
            <Download className="size-4" />
            Install Ubuntu agent
          </Button>
        ) : null}
      </div>

      {confirming ? (
        <Alert className="border-status-warn/50 bg-status-warn/10">
          <TriangleAlert className="size-4 text-status-warn" />
          <AlertTitle>Change this server’s SNMP service?</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>
              This runs <code>apt-get</code>, replaces <code>/etc/snmp/snmpd.conf</code> after creating a
              timestamped backup, and restarts <code>snmpd</code>. The portal service needs root or
              passwordless sudo permission.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void install()} disabled={installing}>
                {installing ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                Install and configure
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={installing}>
                Cancel
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {result ? (
        <Alert>
          <CheckCircle2 className="size-4 text-status-ok" />
          <AlertTitle>Agent ready</AlertTitle>
          <AlertDescription>{result}</AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
