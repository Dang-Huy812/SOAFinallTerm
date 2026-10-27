import { Card } from '../components/ui.jsx';

// Trang mốc: bố cục chung đã chạy, nội dung nghiệp vụ từng màn hình
// sẽ được hoàn thành ở các lượt tiếp theo.
export default function PlaceholderPage({ title, description }) {
  return (
    <div>
      <h1 className="mb-4 text-xl font-bold text-slate-800">{title}</h1>
      <Card className="p-8 text-center text-sm text-slate-500">
        {description || 'Màn hình này sẽ được hoàn thành ở lượt làm việc tiếp theo.'}
      </Card>
    </div>
  );
}
