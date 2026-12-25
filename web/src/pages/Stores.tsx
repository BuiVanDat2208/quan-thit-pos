import CrudPage from '../components/CrudPage';

interface StoreRow {
  id: string;
  name: string;
  address?: string;
  phone?: string;
}

export default function Stores() {
  return (
    <CrudPage<StoreRow>
      title="Cửa hàng"
      endpoint="/stores"
      queryKey="stores-all"
      columns={[
        { key: 'name', label: 'Tên cửa hàng', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'phone', label: 'Số điện thoại' },
        { key: 'address', label: 'Địa chỉ' },
      ]}
      fields={[
        { name: 'name', label: 'Tên cửa hàng', required: true },
        { name: 'phone', label: 'Số điện thoại' },
        { name: 'address', label: 'Địa chỉ', type: 'textarea' },
      ]}
      toPayload={(v) => ({
        name: v.name,
        phone: v.phone || undefined,
        address: v.address || undefined,
      })}
    />
  );
}
