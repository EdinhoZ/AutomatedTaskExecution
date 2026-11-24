# language: en

Feature: HCIspecs content search

  Scenario: Search in HCIspecs
    Given navigate page="inicial"
    When search query="model"
    Then verify search results
