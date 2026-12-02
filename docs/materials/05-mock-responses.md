# Набор mock-ответов

Ответы mock-API банка на каждый эндпоинт, успешные и с ошибками. Получены вызовом того же обработчика, что использует приложение. Длинные списки сокращены до трёх элементов; полные ответы — в `mock-responses.json`.

Все данные синтетические: компании, контрагенты, номера счетов (коды банков FINP и DEMO вымышленные) и операции. Суммы в белорусских рублях (BYN), дата снимка — 20.11.2026. Файл собран скриптом `scripts/build-materials.mjs`.

## Профиль клиента

`GET /bank/v1/profile` → **HTTP 200**

Ответ:

```json
{
  "id": "co_furniture",
  "name": "Демо Мебель",
  "time_zone": "Europe/Moscow",
  "business_date": "2026-11-20"
}
```

## Счета

`GET /bank/v1/accounts` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "acc_main",
      "name": "Основной расчётный счёт",
      "number": "BY13FINP30121054983909034915",
      "opening_date": "2026-09-01",
      "account_id": "acc_main",
      "company_id": "co_furniture",
      "currency": "BYN",
      "booked_balance_minor": 95470000,
      "held_minor": 3340000,
      "available_balance_minor": 92130000
    },
    {
      "id": "acc_reserve",
      "name": "Резервный счёт",
      "number": "BY76FINP30127732539698042811",
      "opening_date": "2026-09-01",
      "account_id": "acc_reserve",
      "company_id": "co_furniture",
      "currency": "BYN",
      "booked_balance_minor": 12150000,
      "held_minor": 200000,
      "available_balance_minor": 11950000
    }
  ],
  "count": 2
}
```

## Остаток счёта

`GET /bank/v1/accounts/acc_main/balance` → **HTTP 200**

Ответ:

```json
{
  "account_id": "acc_main",
  "currency": "BYN",
  "as_of": "2026-11-20",
  "booked_minor": 95470000,
  "held_minor": 3340000,
  "available_minor": 92130000
}
```

## Выписка за ноябрь, только списания

`GET /bank/v1/accounts/acc_main/transactions?from=2026-11-01&to=2026-11-30&direction=out` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "txn_demo_hold_order",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_equipment",
      "bank_reference": "demo_extra_txn_demo_hold_order",
      "occurred_at": "2026-11-20T07:00:00Z",
      "booked_at": null,
      "booking_date": null,
      "amount_minor": -2500000,
      "status": "pending",
      "category": "equipment",
      "description": "Платёж в обработке банком (заморожено)",
      "document_ref": "EQ-08",
      "counterparty_name": "Демо Оборудование"
    },
    {
      "id": "txn_demo_hold_card",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": null,
      "bank_reference": "demo_extra_txn_demo_hold_card",
      "occurred_at": "2026-11-20T07:00:00Z",
      "booked_at": null,
      "booking_date": null,
      "amount_minor": -840000,
      "status": "pending",
      "category": "fee",
      "description": "Заблокировано по корпоративной карте",
      "document_ref": null,
      "counterparty_name": null
    },
    {
      "id": "txn_f23",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": null,
      "bank_reference": "demo_bank_txn_f23",
      "occurred_at": "2026-11-19T09:00:00Z",
      "booked_at": "2026-11-19T09:10:00Z",
      "booking_date": "2026-11-19",
      "amount_minor": -193000,
      "status": "booked",
      "category": "fee",
      "description": "Пакет банковских услуг",
      "document_ref": null,
      "counterparty_name": null
    },
    "… ещё 8, полностью в mock-responses.json"
  ],
  "count": 11,
  "filters": {
    "counterparty_id": null,
    "category": null,
    "from": "2026-11-01",
    "to": "2026-11-30",
    "direction": "out",
    "status": null,
    "amount_minor": null,
    "document_ref": null
  },
  "source": "bank_transactions"
}
```

## Поиск по контрагенту

`GET /bank/v1/accounts/acc_main/transactions?counterparty_id=cp_landlord&direction=out` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "txn_f09",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_landlord",
      "bank_reference": "demo_bank_txn_f09",
      "occurred_at": "2026-10-05T09:00:00Z",
      "booked_at": "2026-10-05T09:10:00Z",
      "booking_date": "2026-10-05",
      "amount_minor": -9500000,
      "status": "booked",
      "category": "rent",
      "description": "Аренда за октябрь",
      "document_ref": "RENT-10",
      "counterparty_name": "Демо Аренда"
    },
    {
      "id": "txn_f02",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_landlord",
      "bank_reference": "demo_bank_txn_f02",
      "occurred_at": "2026-09-05T09:00:00Z",
      "booked_at": "2026-09-05T09:10:00Z",
      "booking_date": "2026-09-05",
      "amount_minor": -9500000,
      "status": "booked",
      "category": "rent",
      "description": "Аренда за сентябрь",
      "document_ref": "RENT-09",
      "counterparty_name": "Демо Аренда"
    }
  ],
  "count": 2,
  "filters": {
    "counterparty_id": "cp_landlord",
    "category": null,
    "from": null,
    "to": null,
    "direction": "out",
    "status": null,
    "amount_minor": null,
    "document_ref": null
  },
  "source": "bank_transactions"
}
```

## Поиск по сумме

`GET /bank/v1/accounts/acc_main/transactions?amount_minor=9500000` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "txn_f09",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_landlord",
      "bank_reference": "demo_bank_txn_f09",
      "occurred_at": "2026-10-05T09:00:00Z",
      "booked_at": "2026-10-05T09:10:00Z",
      "booking_date": "2026-10-05",
      "amount_minor": -9500000,
      "status": "booked",
      "category": "rent",
      "description": "Аренда за октябрь",
      "document_ref": "RENT-10",
      "counterparty_name": "Демо Аренда"
    },
    {
      "id": "txn_f02",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_landlord",
      "bank_reference": "demo_bank_txn_f02",
      "occurred_at": "2026-09-05T09:00:00Z",
      "booked_at": "2026-09-05T09:10:00Z",
      "booking_date": "2026-09-05",
      "amount_minor": -9500000,
      "status": "booked",
      "category": "rent",
      "description": "Аренда за сентябрь",
      "document_ref": "RENT-09",
      "counterparty_name": "Демо Аренда"
    }
  ],
  "count": 2,
  "filters": {
    "counterparty_id": null,
    "category": null,
    "from": null,
    "to": null,
    "direction": null,
    "status": null,
    "amount_minor": "9500000",
    "document_ref": null
  },
  "source": "bank_transactions"
}
```

## Поиск, который ничего не нашёл

`GET /bank/v1/accounts/acc_main/transactions?amount_minor=100` → **HTTP 200**

Ответ:

```json
{
  "items": [],
  "count": 0,
  "filters": {
    "counterparty_id": null,
    "category": null,
    "from": null,
    "to": null,
    "direction": null,
    "status": null,
    "amount_minor": "100",
    "document_ref": null
  },
  "source": "bank_transactions"
}
```

## Поиск по номеру документа

`GET /bank/v1/accounts/acc_main/transactions?document_ref=RENT-10` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "txn_f09",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_landlord",
      "bank_reference": "demo_bank_txn_f09",
      "occurred_at": "2026-10-05T09:00:00Z",
      "booked_at": "2026-10-05T09:10:00Z",
      "booking_date": "2026-10-05",
      "amount_minor": -9500000,
      "status": "booked",
      "category": "rent",
      "description": "Аренда за октябрь",
      "document_ref": "RENT-10",
      "counterparty_name": "Демо Аренда"
    }
  ],
  "count": 1,
  "filters": {
    "counterparty_id": null,
    "category": null,
    "from": null,
    "to": null,
    "direction": null,
    "status": null,
    "amount_minor": null,
    "document_ref": "RENT-10"
  },
  "source": "bank_transactions"
}
```

## Карточка операции

`GET /bank/v1/accounts/acc_main/transactions/txn_f09` → **HTTP 200**

Ответ:

```json
{
  "id": "txn_f09",
  "company_id": "co_furniture",
  "account_id": "acc_main",
  "counterparty_id": "cp_landlord",
  "bank_reference": "demo_bank_txn_f09",
  "occurred_at": "2026-10-05T09:00:00Z",
  "booked_at": "2026-10-05T09:10:00Z",
  "booking_date": "2026-10-05",
  "amount_minor": -9500000,
  "status": "booked",
  "category": "rent",
  "description": "Аренда за октябрь",
  "document_ref": "RENT-10",
  "counterparty_name": "Демо Аренда",
  "counterparty_kind": "landlord",
  "counterparty_number": "BY84DEMO30125538070510995439",
  "account": {
    "id": "acc_main",
    "name": "Основной расчётный счёт",
    "number": "BY13FINP30121054983909034915"
  },
  "order": null,
  "bill": null,
  "receipt": null
}
```

## Счета к оплате

`GET /bank/v1/accounts/acc_main/obligations` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "obl_wood_paid",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_wood",
      "document_ref": "WOOD-1111",
      "category": "supplies",
      "amount_minor": 10000000,
      "settled_minor": 10000000,
      "created_date": "2026-11-09",
      "due_date": "2026-11-13",
      "status": "paid",
      "counterparty_name": "Демо Снабжение"
    },
    {
      "id": "obl_demo_trans",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_demo_trans",
      "document_ref": "TR-140",
      "category": "logistics",
      "amount_minor": 1860000,
      "settled_minor": 0,
      "created_date": "2026-11-20",
      "due_date": "2026-11-22",
      "status": "open",
      "counterparty_name": "Демо Транс"
    },
    {
      "id": "obl_rent",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_landlord",
      "document_ref": "RENT-11",
      "category": "rent",
      "amount_minor": 10000000,
      "settled_minor": 0,
      "created_date": "2026-11-12",
      "due_date": "2026-11-23",
      "status": "open",
      "counterparty_name": "Демо Аренда"
    },
    "… ещё 4, полностью в mock-responses.json"
  ],
  "count": 7
}
```

## Ожидаемые поступления

`GET /bank/v1/accounts/acc_main/receivables` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "rec_demo_interior",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_demo_interior",
      "document_ref": "INT-40",
      "amount_minor": 12000000,
      "expected_date": "2026-11-23",
      "status": "expected",
      "booked_transaction_id": null,
      "counterparty_name": "Демо Интерьер"
    },
    {
      "id": "rec_client",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_retail",
      "document_ref": "SALE-1125",
      "amount_minor": 30000000,
      "expected_date": "2026-11-25",
      "status": "expected",
      "booked_transaction_id": null,
      "counterparty_name": "Демо Ритейл"
    },
    {
      "id": "rec_demo_salon",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_demo_salon",
      "document_ref": "SALON-51",
      "amount_minor": 6400000,
      "expected_date": "2026-11-28",
      "status": "expected",
      "booked_transaction_id": null,
      "counterparty_name": "Демо Мебельный салон"
    }
  ],
  "count": 3
}
```

## Платёжные поручения

`GET /bank/v1/accounts/acc_main/payments` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "ord_wood_duplicate",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_wood",
      "obligation_id": "obl_wood_paid",
      "document_ref": "WOOD-1111",
      "amount_minor": 10000000,
      "created_at": "2026-11-20T08:55:00Z",
      "scheduled_date": null,
      "status": "draft",
      "idempotency_key": "demo_idem_wood_duplicate",
      "booked_transaction_id": null,
      "failure_code": null,
      "counterparty_name": "Демо Снабжение",
      "blocked": true,
      "warnings": [
        "Этот счёт уже оплачен или отменён."
      ]
    },
    {
      "id": "ord_wood_paid",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_wood",
      "obligation_id": "obl_wood_paid",
      "document_ref": "WOOD-1111",
      "amount_minor": 10000000,
      "created_at": "2026-11-11T08:00:00Z",
      "scheduled_date": null,
      "status": "booked",
      "idempotency_key": "demo_idem_wood_paid",
      "booked_transaction_id": "txn_f18",
      "failure_code": null,
      "counterparty_name": "Демо Снабжение"
    }
  ],
  "count": 2
}
```

## Справочник получателей

`GET /bank/v1/counterparties` → **HTTP 200**

Ответ:

```json
{
  "items": [
    {
      "id": "cp_landlord",
      "name": "Демо Аренда",
      "kind": "landlord",
      "account_number": "BY84DEMO30125538070510995439"
    },
    {
      "id": "cp_logistics",
      "name": "Демо Логистика",
      "kind": "supplier",
      "account_number": "BY94DEMO30122809764242310055"
    },
    {
      "id": "cp_equipment",
      "name": "Демо Оборудование",
      "kind": "supplier",
      "account_number": "BY96DEMO30121063415020958185"
    },
    "… ещё 6, полностью в mock-responses.json"
  ],
  "count": 9
}
```

## Получатель по номеру своего счёта

`POST /bank/v1/counterparties` → **HTTP 200**

Тело запроса:

```json
{
  "account_number": "BY76FINP30127732539698042811"
}
```

Ответ:

```json
{
  "id": "cp_own_acc_reserve",
  "name": "Свой счёт «Резервный счёт»",
  "kind": "own",
  "account_number": "BY76FINP30127732539698042811"
}
```

## Проверка рисков платежа

`POST /bank/v1/payments/check` → **HTTP 200**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "counterparty_id": "cp_landlord",
  "amount_minor": 10000000,
  "obligation_id": "obl_rent",
  "document_ref": "RENT-11"
}
```

Ответ:

```json
{
  "blocked": false,
  "warnings": []
}
```

## Черновик платежа по счёту RENT-11

`POST /bank/v1/payments` → **HTTP 201**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "counterparty_id": "cp_landlord",
  "amount_minor": 10000000,
  "obligation_id": "obl_rent",
  "document_ref": "RENT-11"
}
```

Ответ:

```json
{
  "id": "order_422c60ce-c57c-4488-8175-f9ac60a828b1",
  "company_id": "co_furniture",
  "account_id": "acc_main",
  "counterparty_id": "cp_landlord",
  "obligation_id": "obl_rent",
  "document_ref": "RENT-11",
  "amount_minor": 10000000,
  "created_at": "2026-12-01T21:48:22.142Z",
  "scheduled_date": null,
  "status": "draft",
  "idempotency_key": "order_422c60ce-c57c-4488-8175-f9ac60a828b1",
  "booked_transaction_id": null,
  "failure_code": null,
  "counterparty_name": "Демо Аренда",
  "counterparty_kind": "landlord",
  "bank_details_ref": "demo_payee_rent",
  "blocked": false,
  "warnings": []
}
```

## Пакет черновиков

`POST /bank/v1/payments/batch` → **HTTP 201**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "payments": [
    {
      "account_id": "acc_main",
      "counterparty_id": "cp_logistics",
      "amount_minor": 500000
    },
    {
      "account_id": "acc_main",
      "counterparty_id": "cp_tax",
      "amount_minor": 300000
    }
  ]
}
```

Ответ:

```json
{
  "orders": [
    {
      "id": "order_be28acb3-a706-4be1-87e7-1a9adc52898e",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_logistics",
      "obligation_id": null,
      "document_ref": null,
      "amount_minor": 500000,
      "created_at": "2026-12-01T21:48:22.149Z",
      "scheduled_date": null,
      "status": "draft",
      "idempotency_key": "order_be28acb3-a706-4be1-87e7-1a9adc52898e",
      "booked_transaction_id": null,
      "failure_code": null,
      "counterparty_name": "Демо Логистика",
      "counterparty_kind": "supplier",
      "bank_details_ref": "demo_payee_logistics",
      "blocked": false,
      "warnings": []
    },
    {
      "id": "order_b8ea8706-df98-4eaa-b83f-1ab18776bd66",
      "company_id": "co_furniture",
      "account_id": "acc_main",
      "counterparty_id": "cp_tax",
      "obligation_id": null,
      "document_ref": null,
      "amount_minor": 300000,
      "created_at": "2026-12-01T21:48:22.150Z",
      "scheduled_date": null,
      "status": "draft",
      "idempotency_key": "order_b8ea8706-df98-4eaa-b83f-1ab18776bd66",
      "booked_transaction_id": null,
      "failure_code": null,
      "counterparty_name": "Условный налоговый получатель",
      "counterparty_kind": "government",
      "bank_details_ref": "demo_payee_tax",
      "blocked": false,
      "warnings": []
    }
  ],
  "total": 800000,
  "remaining": 91330000
}
```

## Отмена черновика

`POST /bank/v1/payments/order_422c60ce-c57c-4488-8175-f9ac60a828b1/cancel` → **HTTP 200**

Ответ:

```json
{
  "id": "order_422c60ce-c57c-4488-8175-f9ac60a828b1",
  "company_id": "co_furniture",
  "account_id": "acc_main",
  "counterparty_id": "cp_landlord",
  "obligation_id": "obl_rent",
  "document_ref": "RENT-11",
  "amount_minor": 10000000,
  "created_at": "2026-12-01T21:48:22.142Z",
  "scheduled_date": null,
  "status": "cancelled",
  "idempotency_key": "order_422c60ce-c57c-4488-8175-f9ac60a828b1",
  "booked_transaction_id": null,
  "failure_code": null,
  "counterparty_name": "Демо Аренда",
  "counterparty_kind": "landlord",
  "bank_details_ref": "demo_payee_rent"
}
```

## Ошибка 400: отрицательная сумма

`POST /bank/v1/payments` → **HTTP 400**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "counterparty_id": "cp_landlord",
  "amount_minor": -500000
}
```

Ответ:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "amount_minor должен быть положительным целым числом копеек."
  }
}
```

## Ошибка 400: нет получателя

`POST /bank/v1/payments` → **HTTP 400**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "amount_minor": 500000
}
```

Ответ:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Не указан получатель counterparty_id."
  }
}
```

## Ошибка 400: неверная дата в фильтре

`GET /bank/v1/accounts/acc_main/transactions?from=20.11.2026` → **HTTP 400**

Ответ:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Даты from и to задаются как ГГГГ-ММ-ДД."
  }
}
```

## Ошибка 403: исполнение без подтверждения клиента

`POST /bank/v1/payments/order_422c60ce-c57c-4488-8175-f9ac60a828b1/execute` → **HTTP 403**

Ответ:

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Платёж исполняется только после подтверждения клиента через /api/orders/{id}/confirm."
  }
}
```

## Ошибка 404: нет счёта

`GET /bank/v1/accounts/acc_missing/balance` → **HTTP 404**

Ответ:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Счёт не найден."
  }
}
```

## Ошибка 404: получатель без реквизитов

`POST /bank/v1/payments` → **HTTP 404**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "counterparty_id": "cp_retail",
  "amount_minor": 500000
}
```

Ответ:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "У получателя нет платёжных реквизитов в справочнике."
  }
}
```

## Ошибка 409: документ уже оплачен

`POST /bank/v1/payments` → **HTTP 409**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "counterparty_id": "cp_wood",
  "amount_minor": 10000000,
  "obligation_id": "obl_wood_paid",
  "document_ref": "WOOD-1111"
}
```

Ответ:

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Этот счёт уже оплачен или отменён."
  }
}
```

## Ошибка 409: недостаточно средств

`POST /bank/v1/payments` → **HTTP 409**

Тело запроса:

```json
{
  "account_id": "acc_main",
  "counterparty_id": "cp_equipment",
  "amount_minor": 900000000
}
```

Ответ:

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Недостаточно доступных средств."
  }
}
```

## Ошибка 500: банк недоступен

`GET /bank/v1/accounts/acc_main/balance` → **HTTP 500**

Ответ:

```json
{
  "error": {
    "code": "BANK_TEMPORARILY_UNAVAILABLE",
    "message": "Банковский сервис временно недоступен."
  }
}
```
