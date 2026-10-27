import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Input, Spinner } from '../../components/ui.jsx';
import { formatDateTime, formatVND } from '../../utils/format.js';

const TX_LABELS = { PAYMENT: 'Thanh toán', REFUND: 'Hoàn tiền', TOPUP: 'Nạp tiền' };
const PAGE_SIZE = 20;
const TOPUP_MIN = 10000;
const TOPUP_MAX = 100000000;

// Trang ví: số dư, nạp tiền (số nguyên 10.000 - 100.000.000) và lịch sử
// giao dịch phân trang bằng limit/offset.
export default function WalletPage() {
  const [balance, setBalance] = useState(null);
  const [txs, setTxs] = useState([]);
  const [txTotal, setTxTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [amount, setAmount] = useState('');
  const [topupBusy, setTopupBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const w = await api.getWallet();
      setBalance(w.balance);
      const t = await api.getTransactions(PAGE_SIZE, offset);
      setTxs(t.items || []);
      setTxTotal(t.total || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [offset]);

  useEffect(() => {
    load();
  }, [load]);

  const amountNum = /^\d+$/.test(amount) ? parseInt(amount, 10) : NaN;
  const amountError =
    amount === ''
      ? ''
      : !Number.isInteger(amountNum) || amountNum < TOPUP_MIN || amountNum > TOPUP_MAX
        ? `Số tiền phải là số nguyên từ ${formatVND(TOPUP_MIN)} đến ${formatVND(TOPUP_MAX)}`
        : '';
  const canTopup = Number.isInteger(amountNum) && amountNum >= TOPUP_MIN && amountNum <= TOPUP_MAX && !topupBusy;

  async function handleTopup(e) {
    e.preventDefault();
    if (!canTopup) return;
    setTopupBusy(true);
    setNotice('');
    setError('');
    try {
      const d = await api.topup(amountNum);
      setBalance(d.balance);
      setNotice(`Nạp tiền thành công: +${formatVND(d.transaction.amount)}.`);
      setAmount('');
      // Tải lại trang đầu của lịch sử để thấy giao dịch mới nhất
      setOffset(0);
      const t = await api.getTransactions(PAGE_SIZE, 0);
      setTxs(t.items || []);
      setTxTotal(t.total || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setTopupBusy(false);
    }
  }

  const pageStart = txTotal === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + txs.length, txTotal);

  return (
    <div>
      <h1 className="mb-4 text-xl font-bold text-slate-800">Ví của tôi</h1>

      {error && (
        <div className="mb-4">
          <ErrorState error={error} onRetry={load} />
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}

      {loading && balance === null ? (
        <Spinner label="Đang tải ví..." />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Số dư + nạp tiền */}
          <div className="space-y-4">
            <Card className="p-5">
              <p className="text-sm text-slate-500">Số dư khả dụng</p>
              <p className="mt-1 text-3xl font-bold text-primary-600">{formatVND(balance)}</p>
            </Card>
            <Card className="p-5">
              <h2 className="mb-3 text-base font-semibold text-slate-800">Nạp tiền</h2>
              <form onSubmit={handleTopup} className="space-y-3" noValidate>
                <Input
                  label={`Số tiền (${formatVND(TOPUP_MIN)} - ${formatVND(TOPUP_MAX)})`}
                  id="amount"
                  inputMode="numeric"
                  placeholder="VD: 1000000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  error={amountError}
                />
                <Button type="submit" className="w-full" disabled={!canTopup}>
                  {topupBusy ? 'Đang nạp...' : 'Nạp tiền'}
                </Button>
              </form>
            </Card>
          </div>

          {/* Lịch sử giao dịch */}
          <Card className="p-5 lg:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-800">Lịch sử giao dịch</h2>
              <span className="text-xs text-slate-400">
                Hiển thị {pageStart}–{pageEnd} / {txTotal}
              </span>
            </div>
            {!loading && txs.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">Chưa có giao dịch nào.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-400">
                      <th className="py-2 pr-3 font-medium">Loại</th>
                      <th className="py-2 pr-3 font-medium">Số tiền</th>
                      <th className="py-2 pr-3 font-medium">Số dư sau</th>
                      <th className="py-2 pr-3 font-medium">Booking</th>
                      <th className="py-2 font-medium">Thời gian</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txs.map((t) => {
                      const isCredit = t.type !== 'PAYMENT';
                      return (
                        <tr key={t.id} className="border-b border-slate-100">
                          <td className="py-2.5 pr-3">{TX_LABELS[t.type] || t.type}</td>
                          <td className={`py-2.5 pr-3 font-medium ${isCredit ? 'text-green-700' : 'text-slate-800'}`}>
                            {isCredit ? '+' : '−'}{formatVND(t.amount)}
                          </td>
                          <td className="py-2.5 pr-3">{formatVND(t.balanceAfter)}</td>
                          <td className="py-2.5 pr-3">{t.bookingId != null ? `#${t.bookingId}` : '-'}</td>
                          <td className="py-2.5 text-slate-500">{formatDateTime(t.createdAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-4 flex justify-between">
              <Button variant="secondary" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                Trang trước
              </Button>
              <Button variant="secondary" disabled={pageEnd >= txTotal || loading} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Trang sau
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
