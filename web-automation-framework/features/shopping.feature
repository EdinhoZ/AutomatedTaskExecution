# language: en

Feature: Shopping cart

  Scenario: Add product to cart
    Given open product page
    When add to cart
    Then verify cart
