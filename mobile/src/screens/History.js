import { Card, Empty, TransactionRow } from '../ui';

export default function History({ data }) {
    return (
        <Card title="Выписка">
            {data.transactions.length
                ? data.transactions.map((entry) => <TransactionRow key={entry.id} entry={entry} />)
                : <Empty>На этом счёте пока нет операций.</Empty>}
        </Card>
    );
}
