import React from 'react';
import CityArt from './CityArt.jsx';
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

  componentDidCatch() {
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
        <div className="flex min-h-screen items-center justify-center bg-paper p-4">
          <Card className="max-w-md p-8 text-center">
            <div className="mx-auto mb-5 w-44">
              <CityArt city="" hotelId={2} className="h-28 w-full" />
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-lacquer">
              Gián đoạn hiển thị
            </p>
            <h1 className="mt-1 font-serif text-2xl font-semibold text-ink">
              Đã xảy ra sự cố không mong muốn
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ash">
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
