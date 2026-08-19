import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil, Plus, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import type { Branch, BranchInput } from '@noc/shared';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/empty-state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const EMPTY_DRAFT: BranchInput = { name: '', code: '', location: '' };

export function BranchesPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ['branches'], queryFn: api.branches });
  const [draft, setDraft] = useState<BranchInput>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const canEdit = can('admin');
  const isManual = data?.source === 'manual';

  function openCreate() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setShowForm(true);
  }

  function openEdit(branch: Branch) {
    setEditingId(branch.id);
    setDraft({ name: branch.name, code: branch.code, location: branch.location });
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.name.trim()) return;
    setSaving(true);
    try {
      if (editingId) {
        await api.updateBranch(editingId, draft);
        toast.success('Branch updated');
      } else {
        await api.createBranch(draft);
        toast.success('Branch added');
      }
      await queryClient.invalidateQueries({ queryKey: ['branches'] });
      closeForm();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the branch');
    } finally {
      setSaving(false);
    }
  }

  async function remove(branch: Branch) {
    try {
      await api.deleteBranch(branch.id);
      await queryClient.invalidateQueries({ queryKey: ['branches'] });
      setRemovingId(null);
      toast.success(`${branch.name} removed`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove the branch');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Branches"
        description="Sites and locations managed by this portal or synchronized from your inventory system."
        actions={
          isManual && canEdit ? (
            <Button onClick={openCreate} disabled={showForm && !editingId}>
              <Plus />
              Add branch
            </Button>
          ) : null
        }
      />

      {data?.source === 'api' ? (
        <Alert>
          <RefreshCw className="size-4" />
          <AlertTitle>Managed by inventory API</AlertTitle>
          <AlertDescription>
            Branches are read-only here while API sync is selected.{' '}
            <Link to="/settings#branches" className="text-primary underline underline-offset-4">
              Change the inventory source
            </Link>
            .
          </AlertDescription>
        </Alert>
      ) : data?.source === 'unconfigured' ? (
        <Alert>
          <Settings2 className="size-4" />
          <AlertTitle>Choose how branches are managed</AlertTitle>
          <AlertDescription>
            Select manual management or an inventory API in{' '}
            <Link to="/settings#branches" className="text-primary underline underline-offset-4">
              Branch settings
            </Link>
            . Manual branch controls stay hidden until manual management is saved.
          </AlertDescription>
        </Alert>
      ) : null}

      {showForm && isManual && canEdit ? (
        <Card>
          <form onSubmit={(event) => void submit(event)}>
            <CardHeader>
              <CardTitle className="text-base">{editingId ? 'Edit branch' : 'Add branch'}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="branch-name">Name</Label>
                <Input
                  id="branch-name"
                  value={draft.name}
                  maxLength={120}
                  required
                  autoFocus
                  placeholder="Cairo headquarters"
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="branch-code">Code</Label>
                <Input
                  id="branch-code"
                  value={draft.code ?? ''}
                  maxLength={40}
                  placeholder="CAI-HQ"
                  onChange={(event) => setDraft({ ...draft, code: event.target.value })}
                />
              </div>
              <div className="space-y-2 sm:col-span-2 lg:col-span-1">
                <Label htmlFor="branch-location">Location</Label>
                <Input
                  id="branch-location"
                  value={draft.location ?? ''}
                  maxLength={160}
                  placeholder="Cairo, Egypt"
                  onChange={(event) => setDraft({ ...draft, location: event.target.value })}
                />
              </div>
            </CardContent>
            <CardFooter className="justify-end gap-2 border-t">
              <Button type="button" variant="ghost" onClick={closeForm} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !draft.name.trim()}>
                {saving ? <Loader2 className="animate-spin" /> : null}
                {editingId ? 'Save changes' : 'Add branch'}
              </Button>
            </CardFooter>
          </form>
        </Card>
      ) : null}

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : isError ? (
        <EmptyState
          icon="Building2"
          title="Cannot load branches"
          description="The inventory service is unavailable. Check the API server and try again."
        />
      ) : data?.branches.length ? (
        <Card className="gap-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Branch</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Location</TableHead>
                {isManual && canEdit ? <TableHead className="pr-6 text-right">Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.branches.map((branch) => (
                <TableRow key={branch.id}>
                  <TableCell className="pl-6 font-medium">{branch.name}</TableCell>
                  <TableCell className="text-muted-foreground">{branch.code || '—'}</TableCell>
                  <TableCell className="text-muted-foreground">{branch.location || '—'}</TableCell>
                  {isManual && canEdit ? (
                    <TableCell className="pr-6 text-right">
                      {removingId === branch.id ? (
                        <div className="flex items-center justify-end gap-1">
                          <span className="mr-2 text-xs text-muted-foreground">Remove this branch?</span>
                          <Button size="xs" variant="ghost" onClick={() => setRemovingId(null)}>
                            Cancel
                          </Button>
                          <Button size="xs" variant="destructive" onClick={() => void remove(branch)}>
                            Remove
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Edit ${branch.name}`}
                            onClick={() => openEdit(branch)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Remove ${branch.name}`}
                            onClick={() => setRemovingId(branch.id)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ) : (
        <EmptyState
          icon="Building2"
          title="No branches yet"
          description={
            isManual
              ? 'Add the first site you want to manage from this portal.'
              : data?.source === 'api'
                ? 'No branches have been synchronized from the inventory API yet.'
                : 'Choose an inventory source in Settings before adding branches.'
          }
          action={
            isManual && canEdit ? (
              <Button size="sm" onClick={openCreate}>
                <Plus />
                Add branch
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );
}
