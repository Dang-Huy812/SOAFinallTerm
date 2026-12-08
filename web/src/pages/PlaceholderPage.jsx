import { EmptyState } from '../components/ui.jsx';

export default function PlaceholderPage({ title, description }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md">
        <EmptyState
          title={title || 'Không tìm thấy trang'}
          description={description || 'Đường dẫn bạn truy cập không tồn tại hoặc đã được thay đổi.'}
          actionLabel="Về trang chủ"
          actionTo="/"
        />
      </div>
    </div>
  );
}
