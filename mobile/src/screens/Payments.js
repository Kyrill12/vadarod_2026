import { categories, dateLabel, formatMoney, unpaid } from '../format';
import { Button, Card, Empty, OrderCard, Row } from '../ui';

export default function Payments({ data, onAsk, onOrderAction }) {
    const bills = data.bills.filter(unpaid);
    return (
        <>
            <Card title="Счета к оплате">
                {bills.length ? bills.map((bill) => (
                    <Row key={bill.id} icon="file-text" title={categories[bill.category] ?? bill.counterparty_name}
                        subtitle={`${bill.document_ref} · до ${dateLabel(bill.due_date)}`}
                        amount={formatMoney(bill.amount_minor - bill.settled_minor)}>
                        <Button title="Оплатить" kind="secondary" small onPress={() => onAsk(`Оплати ${bill.document_ref}`)} />
                    </Row>
                )) : <Empty>Открытых счетов к оплате нет.</Empty>}
            </Card>
            <Card title="Поручения">
                {data.orders.length
                    ? data.orders.map((order) => <OrderCard key={order.id} order={order} onAction={onOrderAction} />)
                    : <Empty>По этому счёту ещё нет поручений.</Empty>}
            </Card>
        </>
    );
}
