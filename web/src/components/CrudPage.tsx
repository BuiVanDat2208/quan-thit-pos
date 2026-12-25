import { ReactNode, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { numInputDisplay, sanitizeNumericText } from '../lib/format';
import Modal from './Modal';
import { toast } from './Toast';

export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'select' | 'textarea' | 'checkbox' | 'datetime' | 'password' | 'json' | 'multiselect';
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
  hideOnEdit?: boolean;
}
export interface Column<T> { key: string; label: string; render?: (row: T) => ReactNode; className?: string }

interface Props<T> {
  title: string;
  endpoint: string;
  queryKey: string;
  columns: Column<T>[];
  fields: Field[];
  toPayload?: (v: Record<string, unknown>) => Record<string, unknown>;
  fromRow?: (row: T) => Record<string, unknown>;
  rowActions?: (row: T) => ReactNode;
  extraToolbar?: ReactNode;
  canEdit?: boolean;
  defaults?: Record<string, unknown>;
}

export function Pager({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className="mt-3 flex items-center justify-end gap-2 text-sm">
      <span className="text-slate-500">Tổng {total}</span>
      <button className="btn-outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>‹</button>
      <span>{page}/{pages}</span>
      <button className="btn-outline" disabled={page >= pages} onClick={() => onChange(page + 1)}>›</button>
    </div>
  );
}

export function FieldInput({ f, value, onChange }: { f: Field; value: unknown; onChange: (v: unknown) => void }) {
  switch (f.type) {
    case 'select':
      return (
        <select className="input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} required={f.required}>
          <option value="">-- Chọn --</option>
          {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    case 'multiselect': {
      const arr = (value as string[]) || [];
      return (
        <div className="flex flex-wrap gap-3">
          {f.options?.map((o) => (
            <label key={o.value} className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={arr.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...arr, o.value] : arr.filter((x) => x !== o.value))} />
              {o.label}
            </label>
          ))}
        </div>
      );
    }
    case 'textarea':
    case 'json':
      return <textarea className="input font-mono" rows={f.type === 'json' ? 4 : 3} value={(value as string) ?? ''} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />;
    case 'checkbox':
      return <input type="checkbox" className="h-5 w-5" checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
    case 'number':
      return (
        <input
          type="text"
          inputMode="numeric"
          className="input"
          placeholder={f.placeholder || '0'}
          value={numInputDisplay(value as number | string)}
          required={f.required}
          onChange={(e) => {
            const cleaned = sanitizeNumericText(e.target.value);
            onChange(cleaned === '' ? '' : Number(cleaned));
          }}
        />
      );
    case 'datetime':
      return <input type="datetime-local" className="input" value={(value as string) ?? ''} required={f.required} onChange={(e) => onChange(e.target.value)} />;
    default:
      return <input type={f.type === 'password' ? 'password' : 'text'} className="input" value={(value as string) ?? ''} placeholder={f.placeholder} required={f.required} onChange={(e) => onChange(e.target.value)} />;
  }
}

export default function CrudPage<T extends { id: string }>(p: Props<T>) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<T | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const limit = 20;
  const canEdit = p.canEdit ?? true;

  const { data, isLoading } = useQuery({
    queryKey: [p.queryKey, page, q],
    queryFn: async () => (await api.get(p.endpoint, { params: { page, limit, q: q || undefined } })).data,
  });
  const rows = listOf<T>(data);
  const total = (data as { total?: number })?.total ?? rows.length;

  const save = useMutation({
    mutationFn: async () => {
      const payload = p.toPayload ? p.toPayload(form) : form;
      if (editing) return api.patch(`${p.endpoint}/${editing.id}`, payload);
      return api.post(p.endpoint, payload);
    },
    onSuccess: () => {
      toast.success(
        editing
          ? `Đã cập nhật ${p.title.toLowerCase()} thành công`
          : `Đã thêm mới ${p.title.toLowerCase()} thành công`,
      );
      setOpen(false);
      qc.invalidateQueries({ queryKey: [p.queryKey] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`${p.endpoint}/${id}`),
    onSuccess: () => {
      toast.success(`Đã xoá ${p.title.toLowerCase()} thành công`);
      qc.invalidateQueries({ queryKey: [p.queryKey] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const openForm = (row: T | null) => {
    setEditing(row);
    setForm(row ? (p.fromRow ? p.fromRow(row) : { ...(row as Record<string, unknown>) }) : { ...(p.defaults || {}) });
    setOpen(true);
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-bold">{p.title}</h1>
        <input className="input w-64" placeholder="Tìm kiếm..." value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        {p.extraToolbar}
        {canEdit && <button className="btn-primary" onClick={() => openForm(null)}>+ Thêm mới</button>}
      </div>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              {p.columns.map((c) => <th key={c.key} className={c.className}>{c.label}</th>)}
              <th className="w-40 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={p.columns.length + 1} className="text-center text-slate-400">Đang tải...</td></tr>}
            {!isLoading && !rows.length && <tr><td colSpan={p.columns.length + 1} className="text-center text-slate-400">Chưa có dữ liệu</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                {p.columns.map((c) => (
                  <td key={c.key} className={c.className}>{c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? '')}</td>
                ))}
                <td className="whitespace-nowrap text-right">
                  {p.rowActions?.(r)}
                  {canEdit && <button className="ml-2 text-brand-500 hover:underline" onClick={() => openForm(r)}>Sửa</button>}
                  {canEdit && <button className="ml-2 text-red-600 hover:underline" onClick={() => confirm('Xoá bản ghi này?') && del.mutate(r.id)}>Xoá</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} total={total} limit={limit} onChange={setPage} />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Sửa ${p.title.toLowerCase()}` : `Thêm ${p.title.toLowerCase()}`}
        footer={<>
          <button className="btn-outline" onClick={() => setOpen(false)}>Huỷ</button>
          <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Lưu</button>
        </>}
      >
        <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {p.fields.filter((f) => !(editing && f.hideOnEdit)).map((f) => (
            <div key={f.name} className={f.type === 'textarea' || f.type === 'json' || f.type === 'multiselect' ? 'col-span-2' : ''}>
              <label className="label">{f.label}{f.required && ' *'}</label>
              <FieldInput f={f} value={form[f.name]} onChange={(v) => setForm((s) => ({ ...s, [f.name]: v }))} />
            </div>
          ))}
          <button type="submit" className="hidden" />
        </form>
      </Modal>
    </div>
  );
}
