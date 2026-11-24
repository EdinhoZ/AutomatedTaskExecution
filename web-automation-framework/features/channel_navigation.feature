# language: en

Feature: Channel navigation

  Scenario: Navigate from a video to the channel description
    Given navigate page="inicial"
    When search query="Playwright tutorial"
    And select first result
    And click element="channel name"
    And click element="about tab"
    Then verify visible element="channel description"
