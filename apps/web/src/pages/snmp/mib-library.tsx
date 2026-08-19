import { useRef, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { SnmpMibObjectDefinition } from '@noc/shared';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { DASH, formatBytes, formatRelative } from './format';

/** Matches the body limit the API applies to this endpoint. */
const MAX_MIB_BYTES = 8 * 1024 * 1024;

export function useMibModules() {
  return useQuery({ queryKey: ['snmp-mibs'], queryFn: api.snmpMibs, staleTime: 60_000 });
}

/**
 * The objects of one module, with a filter. Used both for browsing the library
 * and for picking what a device should collect.
 */
export function MibObjectTable({
  moduleId,
  onAdd,
  addedOids,
}: {
  moduleId: string;
  onAdd?: (definition: SnmpMibObjectDefinition) => void;
  addedOids?: Set<string>;
}) {
  const [filter, setFilter] = useState('');
  const { data, isLoading, isError } = useQuery({
    queryKey: ['snmp-mib-objects', moduleId],
    queryFn: () => api.snmpMibObjects(moduleId),
    staleTime: 300_000,
  });

  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError || !data) {
    return (
      <p className="py-6 text-sm text-muted-foreground">
        This module could not be read. It may have failed to parse — check the server log.
      </p>
    );
  }

  const needle = filter.trim().toLowerCase();
  const objects = needle
    ? data.objects.filter(
        (object) =>
          object.name.toLowerCase().includes(needle) ||
          object.oid.includes(needle) ||
          (object.description ?? '').toLowerCase().includes(needle),
      )
    : data.objects;

  return (
    <div className="space-y-3">
      <div className="relative max-w-sm">
        <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={filter}
          className="pl-9"
          placeholder="Filter objects"
          aria-label="Filter MIB objects"
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>

      {objects.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          {data.objects.length === 0
            ? 'This module defines no readable objects.'
            : `Nothing matches “${filter}”.`}
        </p>
      ) : (
        <div className="max-h-96 overflow-auto rounded-lg border">
          <Table>
            <TableHeader className="sticky top-0 bg-card">
              <TableRow>
                <TableHead>Object</TableHead>
                <TableHead>OID</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Access</TableHead>
                {onAdd ? <TableHead className="text-right">Collect</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {objects.map((object) => (
                <TableRow key={object.oid}>
                  <TableCell className="font-medium">
                    {object.name}
                    {object.description ? (
                      <p className="max-w-md truncate text-xs text-muted-foreground">{object.description}</p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{object.oid}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {object.syntax ?? DASH}
                    {object.mode === 'walk' ? (
                      <Badge variant="outline" className="ml-2 text-[10px]">
                        table
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{object.access ?? DASH}</TableCell>
                  {onAdd ? (
                    <TableCell className="text-right">
                      {addedOids?.has(object.oid) ? (
                        <span className="text-xs text-muted-foreground">Added</span>
                      ) : (
                        <Button
                          size="xs"
                          variant="outline"
                          aria-label={`Collect ${object.name}`}
                          onClick={() => onAdd(object)}
                        >
                          <Plus />
                          Add
                        </Button>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export function MibLibraryPanel() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useMibModules();
  const [uploading, setUploading] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const canEdit = can('admin');

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_MIB_BYTES) {
      toast.error(`${file.name} is larger than ${formatBytes(MAX_MIB_BYTES)}`);
      return;
    }

    setUploading(true);
    try {
      const { module } = await api.uploadSnmpMib(file.name, await file.text());
      await queryClient.invalidateQueries({ queryKey: ['snmp-mibs'] });
      toast.success(`${module.name} loaded — ${module.objectCount} objects`);
      if (module.unresolvedImports.length > 0) {
        toast.warning(
          `${module.name} imports ${module.unresolvedImports.join(', ')}, which are not loaded. Upload them for complete definitions.`,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load this MIB');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function remove(id: string, name: string) {
    try {
      await api.deleteSnmpMib(id);
      await queryClient.invalidateQueries({ queryKey: ['snmp-mibs'] });
      if (openId === id) setOpenId(null);
      setRemovingId(null);
      toast.success(`${name} removed from the library`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove this MIB');
    }
  }

  const modules = data?.modules ?? [];
  const openModule = modules.find((module) => module.id === openId) ?? null;

  return (
    <div className="space-y-4">
      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add a MIB module</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="space-y-2">
              <Label htmlFor="mib-file">MIB file</Label>
              <Input
                id="mib-file"
                ref={fileInput}
                type="file"
                accept=".mib,.txt,.my"
                disabled={uploading}
                className="sm:w-96"
                aria-describedby="mib-file-hint"
                onChange={(event) => void upload(event)}
              />
            </div>
            <p id="mib-file-hint" className="pb-2 text-xs text-muted-foreground">
              {uploading ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="size-3 animate-spin" /> Parsing…
                </span>
              ) : (
                'The vendor MIB is parsed on upload, stored under data/mibs, and its objects become selectable for every device.'
              )}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : isError ? (
        <EmptyState
          icon="Database"
          title="Cannot load the MIB library"
          description="The API is unavailable. Check the server and try again."
        />
      ) : (
        <Card className="gap-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Module</TableHead>
                <TableHead className="text-right">Objects</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Added</TableHead>
                <TableHead className="pr-6 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {modules.map((module) => (
                <TableRow key={module.id}>
                  <TableCell className="pl-6 font-medium">
                    {module.name}
                    {module.unresolvedImports.length > 0 ? (
                      <p className="text-xs text-status-warn">
                        Missing imports: {module.unresolvedImports.join(', ')}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">{module.objectCount}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {module.builtIn ? (
                      <Badge variant="outline" className="text-[10px]">
                        Built in
                      </Badge>
                    ) : (
                      `${module.fileName} · ${formatBytes(module.sizeBytes)}`
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {module.builtIn ? DASH : `${formatRelative(module.uploadedAt)} by ${module.uploadedBy ?? DASH}`}
                  </TableCell>
                  <TableCell className="pr-6 text-right">
                    {removingId === module.id ? (
                      <div className="flex items-center justify-end gap-1">
                        <span className="mr-2 text-xs text-muted-foreground">
                          Remove it? Devices keep polling their OIDs.
                        </span>
                        <Button size="xs" variant="ghost" onClick={() => setRemovingId(null)}>
                          Cancel
                        </Button>
                        <Button
                          size="xs"
                          variant="destructive"
                          onClick={() => void remove(module.id, module.name)}
                        >
                          Remove
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setOpenId(openId === module.id ? null : module.id)}
                        >
                          {openId === module.id ? 'Hide' : 'Browse'}
                        </Button>
                        {canEdit && !module.builtIn ? (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Remove ${module.name}`}
                            onClick={() => setRemovingId(module.id)}
                          >
                            <Trash2 />
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      {openModule ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              <span className="inline-flex items-center gap-2">
                <FileUp className="size-4 text-muted-foreground" />
                {openModule.name}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <MibObjectTable moduleId={openModule.id} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
