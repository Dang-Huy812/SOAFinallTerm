import React from 'react';
import { Button, Card } from './ui.jsx';

// Error Boundary ngăn màn hình trắng khi phát sinh lỗi JavaScript render.
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    // Không ghi log thông tin nhạy cảm
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
          <Card className="max-w-md p-6 text-center shadow-lg">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h1 className="text-lg font-bold text-slate-800">Đã xảy ra sự cố không mong muốn</h1>
            <p className="mt-2 text-sm text-slate-600">
              Giao diện tạm thời gặp trục trặc khi tải nội dung. Vui lòng tải lại trang hoặc quay về trang chủ.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Button variant="secondary" onClick={this.handleGoHome}>
                Về trang chủ
              </Button>
              <Button onClick={this.handleReload}>
                Tải lại trang
              </Button>
            </div>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}
