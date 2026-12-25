import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '@/api';
import { addDaysISO, todayLocalISO } from '../../../core/common/dates';
import type { AuditEntry, User } from '@/api/types';
import { ACTION_FILTERS, actionLabel, actionBadgeVariant, formatDateTime, resolveEntryName, tableLabel } from '@/lib/audit';
import { TABLE_LABELS } from '@/lib/audit-labels';
import { AuditDetailDialog } from '@/components/admin/AuditDetailDialog';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Combobox } from '@/components/ui/combobox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { DataPagination } from '@/components/ui/data-pagination';
import {
  ChevronDown,
  Filter,
  RotateCcw,
  Eye,
  ShieldAlert,
  AlertTriangle,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PAGE_SIZE = 10;

const TABLE_OPTIONS = Object.keys(TABLE_LABELS);

// ---------------------------------------------------------------------------
// Filter state
// ---------------------------------------------------------------------------

interface AuditFilters {
  startDate: string;
  endDate: string;
  userId: string; // 'all' or numeric string
  actions: string[]; // names from ACTION_FILTERS; empty = all
  tableName: string; // 'all' or table name
}

/** This month so far. Another page can ask for one kind of entry, and gets those of the last month. */
function createDefaultFilters(action?: string): AuditFilters {
  const today = todayLocalISO();
  return {
    startDate: action ? addDaysISO(today, -30) : `${today.slice(0, 8)}01`, endDate: today, userId: 'all',
    actions: ACTION_FILTERS.filter(({ codes }) => action && codes.includes(action)).map(({ label }) => label), tableName: 'all',
  };
}

// ---------------------------------------------------------------------------
// AuditPage
// ---------------------------------------------------------------------------

export function AuditPage() {
  const { t } = useTranslation();

  // ---- Filter state ----
  const location = useLocation();
  const [filters, setFilters] = useState(() => createDefaultFilters((location.state as { action?: string } | null)?.action));

  // ---- Data state ----
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  // ---- Detail dialog state ----
  const [detailEntry, setDetailEntry] = useState<AuditEntry | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  // ---- Load users on mount ----
  useEffect(() => {
    async function loadUsers() {
      try {
        const data = await api.users.getAll();
        if (Array.isArray(data)) {
          setUsers(data);
        }
      } catch {
        // Users list is non-critical; filter will still work without it
      }
    }
    loadUsers();
  }, []);

  // ---- Fetch audit entries ----
  const fetchEntries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const apiFilters: Record<string, unknown> = {
        start_date: filters.startDate,
        end_date: filters.endDate,
        limit: PAGE_SIZE,
        page: page,
      };
      if (filters.userId !== 'all') {
        apiFilters.user_id = Number(filters.userId);
      }
      if (filters.actions.length > 0) {
        apiFilters.action = ACTION_FILTERS.filter(({ label }) => filters.actions.includes(label)).flatMap(({ codes }) => codes).join(',');
      }
      if (filters.tableName !== 'all') {
        apiFilters.table_name = filters.tableName;
      }

      const result = await api.audit.getAll(apiFilters);
      setEntries(Array.isArray(result.data) ? result.data : []);
      setTotalPages(result.totalPages ?? 1);
      setTotal(result.total ?? 0);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      toast.error(t('Failed to load audit log'));
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [filters.startDate, filters.endDate, filters.userId, filters.actions, filters.tableName, page, t]);

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  // ---- Filter handlers ----
  function updateFilter<K extends keyof AuditFilters>(key: K, value: AuditFilters[K]) {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  }

  function handleApply() {
    setPage(1);
    fetchEntries();
  }

  function handleReset() {
    setFilters(createDefaultFilters());
    setPage(1);
  }

  // ---- Detail handlers ----
  function handleViewDetail(entry: AuditEntry) {
    setDetailEntry(entry);
    setDetailOpen(true);
  }

  // ---- Pagination ----

  // ---- Render ----
  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-4">
      {/* ---- Filter Bar ---- */}
      <Card data-tour="audit-filter">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-end gap-3">
            {/* Date range: From */}
            <div className="space-y-1.5">
              <Label className="text-xs">{t('From')}</Label>
              <DateField className="w-40" aria-label={t('From')} value={filters.startDate} onChange={(day) => updateFilter('startDate', day)} />
            </div>

            {/* Date range: To */}
            <div className="space-y-1.5">
              <Label className="text-xs">{t('To')}</Label>
              <DateField className="w-40" aria-label={t('To')} value={filters.endDate} onChange={(day) => updateFilter('endDate', day)} />
            </div>

            {/* User filter */}
            <div className="space-y-1.5">
              <Label className="text-xs">{t('User')}</Label>
              <Combobox
                value={filters.userId}
                onValueChange={(v) => updateFilter('userId', v)}
                options={users.map((user) => ({
                  value: String(user.id),
                  label: user.full_name || user.username,
                  keywords: user.username,
                }))}
                allOption={t('All')}
                allValue="all"
                searchPlaceholder={t('Search users...')}
                emptyText={t('No users found')}
                className="w-40"
              />
            </div>

            {/* Action filter (multi-select) */}
            <div className="space-y-1.5">
              <Label className="text-xs">
                <Filter className="me-1 inline h-3 w-3" />
                {t('Action')}
              </Label>
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className="flex h-9 w-52 items-center justify-between rounded-md border border-input bg-transparent px-3 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring">
                    <span className="truncate">
                      {filters.actions.length === 0
                        ? t('All')
                        : filters.actions.length === 1
                          ? t(filters.actions[0])
                          : t('{{count}} selected', { count: filters.actions.length })}
                    </span>
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="max-h-80 w-72 overflow-auto p-2">
                  <button
                    type="button"
                    className="mb-1 w-full rounded px-2 py-1 text-start text-xs text-muted-foreground hover:bg-muted"
                    onClick={() => updateFilter('actions', [])}
                  >
                    {t('Clear All')}
                  </button>
                  {ACTION_FILTERS.map(({ label }) => (
                    <label key={label} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-primary"
                        checked={filters.actions.includes(label)}
                        onChange={(e) => updateFilter('actions', e.target.checked
                          ? [...filters.actions, label]
                          : filters.actions.filter((a) => a !== label))}
                      />
                      {t(label)}
                    </label>
                  ))}
                </PopoverContent>
              </Popover>
            </div>

            {/* Table filter */}
            <div className="space-y-1.5">
              <Label className="text-xs">{t('Table')}</Label>
              <Select
                value={filters.tableName}
                onValueChange={(v) => updateFilter('tableName', v)}
              >
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('All')}</SelectItem>
                  {TABLE_OPTIONS.map((table) => (
                    <SelectItem key={table} value={table}>
                      {t(tableLabel(table))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Spacer to push buttons to the right when there's room */}
            <div className="flex-1" />

            {/* Apply */}
            <Button onClick={handleApply} className="shrink-0">
              <Filter className="me-1.5 h-4 w-4" />
              {t('Apply')}
            </Button>

            {/* Reset */}
            <Button variant="outline" onClick={handleReset} className="shrink-0">
              <RotateCcw className="me-1.5 h-4 w-4" />
              {t('Reset')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* ---- Audit Table ---- */}
      <div className="flex-1 overflow-auto rounded-md border" data-tour="audit-list">
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 10 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <AlertTriangle className="h-12 w-12 text-destructive/40" />
            <p className="mt-3 text-sm font-medium text-destructive">
              {error}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={fetchEntries}
            >
              <RotateCcw className="me-1.5 h-4 w-4" />
              {t('Try again')}
            </Button>
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <ShieldAlert className="h-12 w-12 text-muted-foreground/40" />
            <p className="mt-3 text-sm font-medium text-muted-foreground">
              {t('No audit entries found')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground/70">
              {t('Try adjusting your filters or date range.')}
            </p>
          </div>
        ) : (
          <Table className="sticky-col">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 text-center">#</TableHead>
                <TableHead>{t('Time')}</TableHead>
                <TableHead>{t('User')}</TableHead>
                <TableHead>{t('Action')}</TableHead>
                <TableHead>{t('Record')}</TableHead>
                <TableHead className="text-end">{t('Details')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry, i) => (
                <TableRow key={entry.id}>
                  <TableCell className="text-center tabular-nums text-muted-foreground">{(page - 1) * PAGE_SIZE + i + 1}</TableCell>
                  {/* Time */}
                  <TableCell className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">
                    {formatDateTime(entry.created_at)}
                  </TableCell>

                  {/* User */}
                  <TableCell className="font-medium">
                    {entry.username || (entry.user_id ? `#${entry.user_id}` : t('System'))}
                  </TableCell>

                  {/* Action badge */}
                  <TableCell>
                    <Badge variant={actionBadgeVariant(entry.action)}>
                      {t(actionLabel(entry.action))}
                    </Badge>
                  </TableCell>

                  {/* What it is about, by name: the number of a record tells nobody anything */}
                  <TableCell className="text-sm">
                    {resolveEntryName(entry)}
                    {entry.batch_number && <span className="ms-1 text-xs text-muted-foreground">({entry.batch_number})</span>}
                    {entry.table_name && (
                      <span className="block text-xs text-muted-foreground">
                        {t(tableLabel(entry.table_name))}{entry.record_id != null ? ` #${entry.record_id}` : ''}
                      </span>
                    )}
                  </TableCell>

                  {/* Details button */}
                  <TableCell className="text-end">
                    {(entry.old_values || entry.new_values) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleViewDetail(entry)}
                      >
                        <Eye className="me-1.5 h-4 w-4" />
                        {t('View')}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">{'\u2014'}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {/* ---- Pagination ---- */}
      <DataPagination
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
      />

      <AuditDetailDialog open={detailOpen} onOpenChange={setDetailOpen} entry={detailEntry} />
    </div>
  );
}
