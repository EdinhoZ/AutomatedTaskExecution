# language: en

Feature: Navigation

  Scenario: Navigate to a page
    Given navigate page="inicial"
    When navigate page="contactos"
    Then verify page page="contactos"

  Scenario: Go back
    Given navigate page="inicial"
    And navigate page="contactos"
    When go back
    Then verify page page="inicial"
