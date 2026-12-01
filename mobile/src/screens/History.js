import { Card, Empty, TransactionRow } from '../ui';

// Export is a Pro and Max feature; on other plans the same link leads to the plans screen.
export default function History({ data, onOpen, onReport }) {
    return (
        <Card title="Выписка" action={data.tariff?.plan.reports ? 'Выгрузить в Excel' : 'Excel — на Pro'} onAction={onReport}>
            {data.transactions.length
                ? data.transactions.map((entry) => <TransactionRow key={entry.id} entry={entry} onPress={onOpen} />)
                : <Empty>На этом счёте пока нет операций.</Empty>}
        </Card>
    );
}
