# Scenario: checkout

Flow: from the cart to the order confirmation.

## S1: open the cart

- S1.E1: the cart lists 2 items and a total of 40,00 KM
- S1.E2: the error summary takes focus after an empty submit (inspect F7, fix by craft forms/playbook.md#errors)

## S2: open a product that no longer exists

Signal: 404 /api/products/999
Signal: console Product not found
- S2.E1: the page says the product is gone and links back to the shop

## S3: submit the order

Signal: pageerror ResizeObserver loop
- S3.E1: the confirmation shows the order number
