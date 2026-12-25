import CrudPage from '../components/CrudPage';
import { fmt, money } from '../lib/format';

interface Customer {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  points?: number;
  debt?: number;
}

export default function Customers() {
  return (
    <CrudPage<Customer>
      title="Khách hàng"
      endpoint="/customers"
      queryKey="customers"
      columns={[
        { key: 'name', label: 'Tên khách hàng', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'phone', label: 'Số điện thoại' },
        { key: 'email', label: 'Email' },
        { key: 'address', label: 'Địa chỉ' },
        { key: 'points', label: 'Điểm tích luỹ', className: 'text-right', render: (r) => fmt(r.points) },
        {
          key: 'debt',
          label: 'Công nợ',
          className: 'text-right font-medium',
          render: (r) => <span className={Number(r.debt) > 0 ? 'text-red-600' : 'text-slate-500'}>{money(r.debt)}</span>,
        },
      ]}
      fields={[
        { name: 'name', label: 'Họ tên', required: true },
        { name: 'phone', label: 'Số điện thoại' },
        { name: 'email', label: 'Email' },
        { name: 'address', label: 'Địa chỉ', type: 'textarea' },
      ]}
      toPayload={(v) => ({
        name: v.name,
        phone: v.phone || undefined,
        email: v.email || undefined,
        address: v.address || undefined,
      })}
    />
  );
}
