import CrudPage from '../components/CrudPage';
import { money } from '../lib/format';

interface Supplier {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  taxCode?: string;
  debt?: number;
}

export default function Suppliers() {
  return (
    <CrudPage<Supplier>
      title="Nhà cung cấp"
      endpoint="/suppliers"
      queryKey="suppliers"
      columns={[
        { key: 'name', label: 'Tên nhà cung cấp', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'phone', label: 'Điện thoại' },
        { key: 'email', label: 'Email' },
        { key: 'address', label: 'Địa chỉ' },
        { key: 'debt', label: 'Công nợ', className: 'text-right font-medium text-red-600', render: (r) => money(r.debt) },
      ]}
      fields={[
        { name: 'name', label: 'Tên nhà cung cấp', required: true },
        { name: 'phone', label: 'Số điện thoại' },
        { name: 'email', label: 'Email' },
        { name: 'taxCode', label: 'Mã số thuế' },
        { name: 'address', label: 'Địa chỉ', type: 'textarea' },
      ]}
      toPayload={(v) => ({
        name: v.name,
        phone: v.phone || undefined,
        email: v.email || undefined,
        taxCode: v.taxCode || undefined,
        address: v.address || undefined,
      })}
    />
  );
}
