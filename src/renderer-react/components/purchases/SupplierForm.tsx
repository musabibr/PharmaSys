import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { api } from '@/api';
import type { Supplier } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { changesOf } from '../../../core/common/edits';

/** Without a supplier it adds a new one. */
export function SupplierForm({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [address, setAddress] = useState(supplier?.address ?? '');
  const [notes, setNotes] = useState(supplier?.notes ?? '');
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const typed = { name: name.trim(), phone: phone.trim() || null, address: address.trim() || null, notes: notes.trim() || null };
    setSaving(true);
    try {
      if (supplier) {
        const changes = changesOf(supplier, typed);
        if (changes) await api.suppliers.update(supplier.id, changes as Partial<Supplier>);
        toast.success(t('Supplier updated successfully'));
      } else {
        await api.suppliers.create(typed as Partial<Supplier>);
        toast.success(t('Supplier created successfully'));
      }
      onSaved();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{supplier ? t('Edit Supplier') : t('Add Supplier')}</DialogTitle></DialogHeader>
        <form onSubmit={(e) => void save(e)} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="sup-name">{t('Name')} <span className="text-destructive">*</span></Label>
            <Input id="sup-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sup-phone">{t('Supplier Phone')}</Label>
            <Input id="sup-phone" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sup-address">{t('Supplier Address')}</Label>
            <Input id="sup-address" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sup-notes">{t('Supplier Notes')}</Label>
            <Textarea id="sup-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving && <Loader2 className="me-1 h-4 w-4 animate-spin" />}{supplier ? t('Save Changes') : t('Add Supplier')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
